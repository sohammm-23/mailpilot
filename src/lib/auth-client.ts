"use client";

import { createAuthClient } from "better-auth/react";

/**
 * Browser-side Better Auth client. Defaults to `/api/auth`, which is where the
 * catch-all route handler is mounted.
 */
export const authClient = createAuthClient();
