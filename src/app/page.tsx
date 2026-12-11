import { redirect } from "next/navigation";

import { SignInButton } from "@/components/sign-in-button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getCurrentSession } from "@/lib/session";

// Session lookup uses request headers; opt out of prerendering so the landing
// page can redirect signed-in users instead of serving a static shell.
export const instant = false;

const examples = [
  {
    title: "Star recruiter emails",
    prompt: "Star emails from recruiters about interviews",
    description: "Keeps interview invitations at the top of your inbox.",
  },
  {
    title: "Archive old newsletters",
    prompt: "Archive newsletters older than a week",
    description: "Clears the noise without losing anything forever.",
  },
  {
    title: "Calendar from email",
    prompt: "Add meeting invites to my calendar",
    description: "Turns invite emails into events with the right time zone.",
  },
] as const;

export default async function Home() {
  const session = await getCurrentSession();
  if (session?.user) {
    redirect("/automations");
  }

  return (
    <div className="flex flex-1 flex-col bg-background">
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-6 py-16 sm:py-24">
        <div className="mb-6 flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-lg bg-primary text-lg text-primary-foreground">
            ✈
          </span>
          <span className="font-mono text-sm tracking-tight text-muted-foreground">
            mailpilot
          </span>
          <Badge variant="secondary">early access</Badge>
        </div>

        <h1 className="max-w-xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          Email automations in plain English
        </h1>
        <p className="mt-4 max-w-xl text-base text-muted-foreground">
          Describe what you want done with your mail. mailpilot compiles it into
          a rule, dry-runs it on old mail, then runs it on new mail — and every
          action is logged with a reason so you can undo it.
        </p>

        <div className="mt-8">
          <SignInButton />
          <p className="mt-2 text-xs text-muted-foreground">
            Connects Gmail and Google Calendar with read/write access you can
            revoke at any time.
          </p>
        </div>

        <section className="mt-14">
          <h2 className="text-sm font-medium text-muted-foreground">
            Things people automate
          </h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {examples.map((example) => (
              <Card key={example.title} size="sm">
                <CardHeader>
                  <CardTitle>{example.title}</CardTitle>
                  <CardDescription>{example.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <p className="rounded-md border border-border/60 bg-muted/40 px-2.5 py-2 font-mono text-xs text-muted-foreground">
                    “{example.prompt}”
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        <p className="mt-16 border-t pt-4 text-xs text-muted-foreground">
          Built for people who would rather write a sentence than click through
          a rule builder.
        </p>
      </main>
    </div>
  );
}
