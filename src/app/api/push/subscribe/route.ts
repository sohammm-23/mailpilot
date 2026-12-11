/**
 * `POST /api/push/subscribe`: store this browser's PushSubscription for the
 * signed-in user. Upserts by endpoint, so re-subscribing refreshes the keys.
 */
import { pushSubscriptionSchema } from "@/lib/push/schema";
import { savePushSubscription } from "@/lib/push/store";
import { getCurrentSession } from "@/lib/session";

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session?.user) {
    return Response.json({ error: "Not signed in" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON body" }, { status: 400 });
  }

  const parsed = pushSubscriptionSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error: "Invalid push subscription",
        detail: parsed.error.issues[0]?.message ?? "Invalid payload",
      },
      { status: 400 },
    );
  }

  await savePushSubscription({
    userId: session.user.id,
    subscription: parsed.data,
    userAgent: request.headers.get("user-agent"),
  });

  return Response.json({ ok: true });
}
