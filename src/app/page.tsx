import Link from "next/link";
import { redirect } from "next/navigation";

import { LandingRouteMap } from "@/components/landing-route-map";
import { SignInButton } from "@/components/sign-in-button";
import { Wordmark } from "@/components/wordmark";
import { getCurrentSession } from "@/lib/session";

// Session lookup uses request headers; opt out of prerendering so the landing
// page can redirect signed-in users instead of serving a static shell.
export const instant = false;

const connects = [
  "Gmail",
  "Google Calendar",
  "Google Sheets",
  "Google Drive",
  "iPhone Shortcuts",
  "YouTube and RSS feeds",
  "Browser push notifications",
  "Scheduled times",
  "Stock and crypto prices",
];

const limits = [
  "Posting to Instagram, WhatsApp or X, or reading your DMs and feeds.",
  "Reading other apps' notifications on your iPhone.",
  "Sending email to an address taken from a message. It only sends to addresses you type, up to 20 a day, with a 60-second undo.",
  "Deleting mail permanently. Deleted mail goes to Trash for 30 days.",
  "Replying to a sender with your other private data, such as your calendar or other emails.",
  "Reading Drive files or spreadsheets it did not create.",
];

export default async function Home() {
  const session = await getCurrentSession();
  if (session?.user) {
    redirect("/automations");
  }

  return (
    <div className="flex flex-1 flex-col bg-background">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-6 pt-7">
        <Wordmark />
        <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
          Automations for your apps
        </p>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 pb-20 pt-16 sm:pt-24">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
          Trigger · step · action
        </p>
        <h1 className="mt-4 max-w-3xl font-display text-[3.2rem] leading-[1.0] tracking-[-0.025em] text-balance sm:text-[5.4rem]">
          Every automation, drawn end to end.
        </h1>
        <p className="mt-7 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
          Write what you want done in a sentence: your mail, calendar, bank
          SMS, spreadsheets or stock prices. mailpilot compiles it into a route
          of triggers and steps, tests it on recent data, and logs every action
          with its reason. You can undo any action that changed something.
        </p>

        <div className="mt-8">
          <SignInButton />
          <p className="mt-3 max-w-md text-xs leading-relaxed text-muted-foreground">
            Google sign-in connects Gmail, Calendar and the spreadsheets
            mailpilot creates. You can revoke access from your Google account
            at any time.
          </p>
        </div>

        <section aria-labelledby="map-heading" className="mt-20">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline pb-3">
            <h2
              id="map-heading"
              className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground"
            >
              Three automations on one map
            </h2>
            <p className="font-mono text-[10px] text-muted-foreground/70">
              shared stations: Gmail · Push
            </p>
          </div>
          <p className="mt-5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            A bank message becomes a row in Expenses. Recruiter mail is starred
            or archived. Meeting invites become calendar events. All three read
            Gmail and end at a push notification.
          </p>
          <div className="mt-8">
            <LandingRouteMap />
          </div>
        </section>

        <section className="mt-20 grid gap-10 border-t border-hairline pt-8 sm:grid-cols-2">
          <div>
            <h2 className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
              Connects to
            </h2>
            <ul className="mt-4 flex flex-col gap-2 text-sm">
              {connects.map((item) => (
                <li key={item} className="flex items-baseline gap-2.5">
                  <span aria-hidden className="text-signal">
                    ●
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h2 className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
              What it will not do
            </h2>
            <ul className="mt-4 flex flex-col gap-2 text-sm text-muted-foreground">
              {limits.map((item) => (
                <li key={item} className="border-l border-hairline pl-3">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <footer className="mt-16 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-5 text-xs text-muted-foreground">
          <p>Early build. One Google account, no team features.</p>
          <Link
            href="/integrations"
            className="link-underline font-mono text-[11px] tracking-wide text-foreground"
          >
            See all integrations
          </Link>
        </footer>
      </main>
    </div>
  );
}
