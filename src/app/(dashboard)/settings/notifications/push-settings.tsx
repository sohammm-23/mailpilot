"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

export type PushDeviceView = {
  id: string;
  endpoint: string;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string | null;
};

type Props = {
  publicKey: string | null;
  devices: PushDeviceView[];
};

type Environment = {
  supported: boolean;
  ios: boolean;
  standalone: boolean;
  permission: NotificationPermission | "unsupported";
};

function detectEnvironment(): Environment {
  if (typeof window === "undefined") {
    return {
      supported: false,
      ios: false,
      standalone: false,
      permission: "unsupported",
    };
  }

  const userAgent = navigator.userAgent;
  const ios =
    /iPad|iPhone|iPod/.test(userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches;
  const supported =
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;

  return {
    supported,
    ios,
    standalone,
    permission: supported ? Notification.permission : "unsupported",
  };
}

/**
 * Browser capabilities never change during a page view, so compute them once
 * and expose them through `useSyncExternalStore`: the server snapshot is null
 * (no hydration mismatch) and the client snapshot is the cached environment.
 */
let cachedEnvironment: Environment | null = null;

function environmentSnapshot(): Environment {
  cachedEnvironment ??= detectEnvironment();
  return cachedEnvironment;
}

function serverEnvironmentSnapshot(): Environment | null {
  return null;
}

function subscribeToEnvironment(): () => void {
  return () => {};
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

function deviceLabel(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  if (/iPhone/.test(userAgent)) return "iPhone";
  if (/iPad/.test(userAgent)) return "iPad";
  if (/Android/.test(userAgent)) return "Android device";
  if (/Macintosh/.test(userAgent)) return "Mac";
  if (/Windows/.test(userAgent)) return "Windows PC";
  if (/Linux/.test(userAgent)) return "Linux device";
  return "Browser";
}

function formatDate(value: string | null): string {
  if (!value) return "never";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: unknown };
    if (typeof data.error === "string") return data.error;
  } catch {
    // fall through
  }
  return `Request failed (${response.status})`;
}

export function PushSettings({ publicKey, devices }: Props) {
  const router = useRouter();
  const environment = useSyncExternalStore(
    subscribeToEnvironment,
    environmentSnapshot,
    serverEnvironmentSnapshot,
  );
  // Permission can be granted from this page, so keep an override on top of
  // the one-time environment snapshot.
  const [permissionOverride, setPermissionOverride] =
    useState<NotificationPermission | null>(null);
  const permission: NotificationPermission | "unsupported" =
    permissionOverride ?? environment?.permission ?? "unsupported";
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [busy, setBusy] = useState<"enable" | "disable" | "test" | null>(null);

  useEffect(() => {
    if (!environment?.supported) return;
    let cancelled = false;

    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(async () => {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        if (!cancelled) setCurrentEndpoint(subscription?.endpoint ?? null);
      })
      .catch(() => {
        // The page still renders; the enable button reports the error.
      });

    return () => {
      cancelled = true;
    };
  }, [environment]);

  const configured = publicKey !== null;
  const unsupported = environment !== null && !environment.supported;
  const needsInstall =
    environment !== null &&
    environment.supported &&
    environment.ios &&
    !environment.standalone;
  const blocked =
    permission === "denied" ||
    (environment !== null && !environment.supported);
  const subscribed =
    currentEndpoint !== null &&
    devices.some((device) => device.endpoint === currentEndpoint);

  async function enable() {
    if (!publicKey) {
      toast.error("Push notifications are not configured on this server.");
      return;
    }

    setBusy("enable");
    try {
      // Must be called directly inside the user gesture (required on iOS).
      const result = await Notification.requestPermission();
      setPermissionOverride(result);
      if (result !== "granted") {
        toast.error(
          result === "denied"
            ? "Notifications are blocked. Allow mailpilot notifications in your device settings."
            : "Notification permission was not granted.",
        );
        return;
      }

      const registration = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none",
      });
      await navigator.serviceWorker.ready;

      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });

      const response = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      });
      if (!response.ok) throw new Error(await errorMessage(response));

      setCurrentEndpoint(subscription.endpoint);
      toast.success("Notifications enabled on this device");
      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Could not enable notifications on this device.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function disable() {
    setBusy("disable");
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        setCurrentEndpoint(null);
        return;
      }

      await subscription.unsubscribe();
      const response = await fetch("/api/push/unsubscribe", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));

      setCurrentEndpoint(null);
      toast.success("Notifications disabled on this device");
      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Could not disable notifications.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function sendTest() {
    setBusy("test");
    try {
      const response = await fetch("/api/push/test", { method: "POST" });
      if (!response.ok) throw new Error(await errorMessage(response));
      toast.success("Test notification sent");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not send a test.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function removeDevice(device: PushDeviceView) {
    try {
      if (device.endpoint === currentEndpoint) {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        await subscription?.unsubscribe();
        setCurrentEndpoint(null);
      }

      const response = await fetch("/api/push/unsubscribe", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint: device.endpoint }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));

      toast.success("Device removed");
      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not remove the device.",
      );
    }
  }

  if (!environment) {
    return (
      <p className="text-sm text-muted-foreground">Checking this device…</p>
    );
  }

  if (unsupported) {
    return (
      <div className="flex flex-col gap-3">
        <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-pending">
          <span aria-hidden className="size-1.5 rounded-full bg-pending" />
          Unsupported
        </p>
        <p className="text-sm text-muted-foreground">
          This browser does not support Web Push. On iPhone, use Safari with iOS
          16.4 or later after adding mailpilot to the Home Screen.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {!configured ? (
        <p className="border-l border-hairline pl-3 text-xs leading-relaxed text-muted-foreground">
          Push notifications are not configured on this server yet. Set{" "}
          <code className="font-mono">PUSH_VAPID_PUBLIC_KEY</code>,{" "}
          <code className="font-mono">PUSH_VAPID_PRIVATE_KEY</code> and{" "}
          <code className="font-mono">PUSH_VAPID_SUBJECT</code>, then restart the
          app.
        </p>
      ) : null}

      {needsInstall ? (
        <div className="flex flex-col gap-3 border-l-2 border-pending pl-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-pending">
            Add to Home Screen first
          </p>
          <p className="text-sm text-muted-foreground">
            On iPhone, Web Push only works in the installed app (iOS 16.4+).
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Open mailpilot in Safari.</li>
            <li>
              Tap the Share button
              <span aria-hidden> (square with an arrow)</span>.
            </li>
            <li>
              Choose <span className="text-foreground">Add to Home Screen</span>{" "}
              and tap <span className="text-foreground">Add</span>.
            </li>
            <li>
              Open mailpilot from the Home Screen, come back to this page, and
              tap Enable notifications.
            </li>
          </ol>
        </div>
      ) : null}

      {blocked ? (
        <p className="text-sm text-muted-foreground">
          Notifications are blocked for mailpilot in this browser. Allow them in
          your browser or device settings, then reload this page.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {subscribed ? (
            <>
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-done">
                <span aria-hidden className="size-1.5 rounded-full bg-done" />
                Enabled on this device
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={disable}
                disabled={busy !== null}
                className="h-11 sm:h-7"
              >
                {busy === "disable" ? "Disabling…" : "Disable on this device"}
              </Button>
            </>
          ) : (
            <Button
              onClick={enable}
              disabled={busy !== null || !configured || needsInstall}
              className="h-11 sm:h-9"
            >
              {busy === "enable" ? "Enabling…" : "Enable notifications"}
            </Button>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={sendTest}
            disabled={busy !== null || devices.length === 0}
            className="h-11 sm:h-7"
          >
            {busy === "test" ? "Sending…" : "Send test notification"}
          </Button>
        </div>
      )}

      {permission === "denied" ? (
        <p className="text-xs text-muted-foreground">
          Permission was denied earlier. On iPhone: Settings → Notifications →
          mailpilot → Allow.
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Devices</h3>
        {devices.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No devices yet. Enable notifications above, or add mailpilot to your
            Home Screen on iPhone.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-hairline border-y border-hairline">
            {devices.map((device) => (
              <li
                key={device.id}
                className="flex flex-wrap items-center gap-2 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">
                      {deviceLabel(device.userAgent)}
                    </span>
                    {device.endpoint === currentEndpoint ? (
                      <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-signal">
                        This device
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Added {formatDate(device.createdAt)} · Last used{" "}
                    {formatDate(device.lastUsedAt)}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => removeDevice(device)}
                  disabled={busy !== null}
                  className="h-11 sm:h-7"
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
