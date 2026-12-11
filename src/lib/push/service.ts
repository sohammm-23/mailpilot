/**
 * The `push` connection exposed to workflows via `ctx.get("push")`.
 *
 * Keeping this tiny object here (instead of importing the sender inside each
 * integration) makes the connection easy to stub in tests and gives future push
 * capabilities one place to grow.
 */
import {
  sendPushToUser,
  type PushMessage,
  type PushSendResult,
} from "@/lib/push/send";

export type PushService = {
  send(message: PushMessage): Promise<PushSendResult>;
};

export function createPushService(userId: string): PushService {
  return {
    send: (message) => sendPushToUser(userId, message),
  };
}
