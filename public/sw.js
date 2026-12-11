/* mailpilot service worker: Web Push display + notification clicks.
 *
 * On iOS, Web Push only works after mailpilot is added to the Home Screen
 * (iOS 16.4+) and permission is granted from a user gesture in the installed
 * app. The page at /settings/notifications walks the user through that.
 */

const DEFAULT_URL = "/automations";
const DEFAULT_ICON = "/icons/icon-192.png";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { body: event.data.text() };
    }
  }

  const title = typeof data.title === "string" ? data.title : "mailpilot";
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    icon: typeof data.icon === "string" ? data.icon : DEFAULT_ICON,
    badge: DEFAULT_ICON,
    tag: typeof data.tag === "string" ? data.tag : "mailpilot",
    renotify: Boolean(data.tag),
    data: {
      url: typeof data.url === "string" ? data.url : DEFAULT_URL,
      receivedAt: Date.now(),
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const target =
    (event.notification.data && event.notification.data.url) || DEFAULT_URL;
  const url = new URL(target, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      // Prefer a window already showing the target page.
      for (const client of windows) {
        if (client.url === url && "focus" in client) return client.focus();
      }

      // Otherwise focus any mailpilot window and navigate it there.
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin) {
          if ("focus" in client) await client.focus();
          if ("navigate" in client) {
            try {
              return await client.navigate(url);
            } catch {
              // Fall through to openWindow for cross-origin https targets.
            }
          }
        }
      }

      return self.clients.openWindow(url);
    })(),
  );
});
