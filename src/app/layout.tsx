import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "mailpilot — email automations in plain English",
  description:
    "Write email automations in plain English. mailpilot compiles them to rules, dry-runs them on old mail, and logs every action so you can undo it.",
  applicationName: "mailpilot",
  manifest: "/manifest.webmanifest",
  // iOS: installable-only web app. `capable` emits apple-mobile-web-app-capable;
  // Web Push on iOS only works in the Home Screen app (iOS 16.4+).
  appleWebApp: {
    capable: true,
    title: "mailpilot",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: "/icons/icon-192.png",
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#171717",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
