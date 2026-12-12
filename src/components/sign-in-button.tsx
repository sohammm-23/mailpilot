"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

export function SignInButton() {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn() {
    setError(null);
    setIsPending(true);

    try {
      const { error: signInError } = await authClient.signIn.social({
        provider: "google",
        callbackURL: "/automations",
        errorCallbackURL: "/",
      });

      if (signInError) {
        setError(
          signInError.message ??
            "Could not start Google sign-in. Please try again.",
        );
        setIsPending(false);
      }
      // On success the browser is redirected to Google, so stay "pending".
    } catch {
      setError("Could not reach the sign-in service. Please try again.");
      setIsPending(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        size="lg"
        onClick={handleSignIn}
        disabled={isPending}
        className="h-11 px-5"
      >
        {isPending ? "Redirecting to Google…" : "Sign in with Google"}
      </Button>
      {error ? (
        <p role="alert" className="max-w-md text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
