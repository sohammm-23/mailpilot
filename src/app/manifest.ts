import type { MetadataRoute } from "next";

/**
 * Web app manifest (`/manifest.webmanifest`). iOS only grants Web Push when
 * mailpilot is installed to the Home Screen, so `display: "standalone"` and the
 * `apple-touch-icon` in `app/layout.tsx` matter as much as the icons here.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "mailpilot",
    short_name: "mailpilot",
    description:
      "Describe an automation in plain English. mailpilot runs it across your apps and logs every action.",
    start_url: "/automations",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#F6F3EC",
    theme_color: "#F6F3EC",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
