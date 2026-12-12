/**
 * `POST /api/push/test`: send a test notification to all of the signed-in
 * user's devices. Used by Settings → Notifications.
 */
import {
  PushNotConfiguredError,
  sendPushToUser,
} from "@/lib/push/send";
import { getCurrentSession } from "@/lib/session";

export async function POST(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session?.user) {
    return Response.json({ error: "Not signed in" }, { status: 401 });
  }

  try {
    const result = await sendPushToUser(session.user.id, {
      title: "mailpilot test notification",
      body: "Notifications are working. Automations can send you updates like this.",
      url: "/settings/notifications",
      tag: "mailpilot-test",
    });

    if (result.sent === 0 && result.failed === 0) {
      return Response.json(
        {
          error:
            "No devices with notifications enabled. Open Settings, then Notifications.",
        },
        { status: 400 },
      );
    }
    if (result.sent === 0) {
      return Response.json(
        {
          error:
            "No device accepted the notification. Remove it and enable notifications again.",
          sent: result.sent,
          failed: result.failed,
        },
        { status: 502 },
      );
    }

    return Response.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof PushNotConfiguredError) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    throw error;
  }
}
