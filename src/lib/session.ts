import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";

/**
 * Read the current Better Auth session (or null) in a server component or
 * route handler. Uses the incoming request headers, so callers must be
 * request-scoped.
 */
export async function getCurrentSession() {
  return auth.api.getSession({ headers: await headers() });
}

/**
 * Require a signed-in user in a server component / route handler. Redirects to
 * the landing page when there is no valid session.
 */
export async function requireUser() {
  const session = await getCurrentSession();
  if (!session?.user) {
    redirect("/");
  }
  return session.user;
}
