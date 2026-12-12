import { notFound } from "next/navigation";
import { MicIcon } from "lucide-react";

import type { WorkflowDisplay } from "@/app/(dashboard)/automations/display";
import { StatusBadge } from "@/components/activity/status-badge";
import { MobileTabBar } from "@/components/dashboard-nav";
import type { WorkflowRunView } from "@/components/activity/run-display";
import { RunsList } from "@/components/activity/runs-list";
import { LandingRouteMap } from "@/components/landing-route-map";
import { MiniRoute } from "@/components/route-line";
import { CategoryBars } from "@/components/spending/category-bars";
import { DailyTrend } from "@/components/spending/daily-trend";
import { PreviewModePicker } from "@/components/automations/preview-mode-picker";
import { WorkflowStepList } from "@/components/automations/workflow-step-list";
import {
  CommandMenuTrigger,
  CommandPalette,
} from "@/components/command-palette";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const MODE_LABELS = ["Suggest", "Ask first", "Auto"];

function PreviewMode({ index }: { index: number }) {
  return (
    <div className="relative inline-flex rounded-md border border-hairline bg-muted p-0.5">
      <span
        aria-hidden
        className="absolute inset-y-0.5 left-0.5 w-[calc((100%-4px)/3)] rounded-[5px] border border-hairline bg-surface"
        style={{ transform: `translateX(${index * 100}%)` }}
      />
      {MODE_LABELS.map((label) => (
        <span
          key={label}
          className={`relative z-[1] flex h-7 min-w-[74px] items-center justify-center px-2 text-xs ${
            MODE_LABELS[index] === label
              ? "text-foreground"
              : "text-muted-foreground"
          }`}
        >
          {label}
        </span>
      ))}
    </div>
  );
}

/**
 * DEV ONLY. Renders the main surfaces with fixed data so the design can be
 * screenshotted without signing in. Never imports server actions or the DB.
 */
export default function DesignPreviewPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  const spendingTotal = "₹18,420";
  const categories = [
    { key: "Food", total: 7240 },
    { key: "Transport", total: 4310 },
    { key: "Bills", total: 3200 },
    { key: "Shopping", total: 2210 },
    { key: "Other", total: 1460 },
  ];
  const daily = Array.from({ length: 30 }, (_, index) => ({
    day: index + 1,
    total:
      [0, 320, 0, 860, 0, 0, 1290, 0, 220, 0, 0, 640, 0, 0, 480][index % 15] ??
      0,
  }));

  const expenseWorkflow: WorkflowDisplay = {
    trigger: {
      type: "ios.message_received",
      title: "Bank SMS arrives",
      integrationId: "ios",
      integrationTitle: "iPhone",
      configSummary: "text contains: debited",
    },
    steps: [
      {
        id: "s1",
        n: 1,
        type: "ai.extract",
        title: "Extract the amount and merchant",
        summary: "Reads the message and returns amount, merchant and currency.",
        sideEffect: false,
        undoable: false,
        inputs: [
          {
            key: "text",
            segments: [
              {
                type: "ref",
                raw: "{{trigger.text}}",
                source: "trigger",
                path: "text",
                label: "trigger · text",
              },
            ],
          },
          {
            key: "fields",
            segments: [
              { type: "text", value: "amount, merchant, currency" },
            ],
          },
        ],
      },
      {
        id: "s2",
        n: 2,
        type: "sheets.append",
        title: "Add a row to Expenses",
        summary: "Appends one row with the date, merchant and amount.",
        sideEffect: true,
        undoable: true,
        inputs: [
          {
            key: "row",
            segments: [
              { type: "text", value: "date, " },
              {
                type: "ref",
                raw: "{{s1.merchant}}",
                source: "s1",
                path: "merchant",
                label: "step 1 · merchant",
              },
              { type: "text", value: ", " },
              {
                type: "ref",
                raw: "{{s1.amount}}",
                source: "s1",
                path: "amount",
                label: "step 1 · amount",
              },
            ],
          },
        ],
      },
      {
        id: "s3",
        n: 3,
        type: "push.notify",
        title: "Send a notification",
        summary: "Tells you the row was written, with the amount.",
        sideEffect: true,
        undoable: false,
        inputs: [
          {
            key: "body",
            segments: [
              { type: "text", value: "Logged " },
              {
                type: "ref",
                raw: "{{s1.amount}}",
                source: "s1",
                path: "amount",
                label: "step 1 · amount",
              },
              { type: "text", value: " at " },
              {
                type: "ref",
                raw: "{{s1.merchant}}",
                source: "s1",
                path: "merchant",
                label: "step 1 · merchant",
              },
            ],
          },
        ],
      },
    ],
  };

  const recruiterWorkflow: WorkflowDisplay = {
    trigger: {
      type: "gmail.new_email",
      title: "New email arrives",
      integrationId: "gmail",
      integrationTitle: "Gmail",
      configSummary: "from: recruiter · subject contains: interview",
    },
    steps: [
      {
        id: "s1",
        n: 1,
        type: "filter",
        title: "Only interview invitations",
        summary: "Stops the run when the subject is not about an interview.",
        sideEffect: false,
        undoable: false,
        inputs: [
          {
            key: "all",
            segments: [{ type: "text", value: "subject contains interview" }],
          },
        ],
      },
      {
        id: "s2",
        n: 2,
        type: "gmail.star",
        title: "Star the message",
        summary: "Adds the star so it stays at the top of the inbox.",
        sideEffect: true,
        undoable: true,
        inputs: [
          {
            key: "gmailId",
            segments: [
              {
                type: "ref",
                raw: "{{trigger.gmailId}}",
                source: "trigger",
                path: "gmailId",
                label: "trigger · gmailId",
              },
            ],
          },
        ],
      },
    ],
  };

  const calendarWorkflow: WorkflowDisplay = {
    trigger: {
      type: "gmail.new_email",
      title: "Meeting invite arrives",
      integrationId: "gmail",
      integrationTitle: "Gmail",
      configSummary: "subject contains: invite",
    },
    steps: [
      {
        id: "s1",
        n: 1,
        type: "ai.extract",
        title: "Read the time and place",
        summary: "Returns start, end and location from the message.",
        sideEffect: false,
        undoable: false,
        inputs: [
          {
            key: "text",
            segments: [
              {
                type: "ref",
                raw: "{{trigger.body}}",
                source: "trigger",
                path: "body",
                label: "trigger · body",
              },
            ],
          },
        ],
      },
      {
        id: "s2",
        n: 2,
        type: "calendar.create_event",
        title: "Add it to the calendar",
        summary: "Creates the event on your primary calendar.",
        sideEffect: true,
        undoable: true,
        inputs: [
          {
            key: "start",
            segments: [
              {
                type: "ref",
                raw: "{{s1.start}}",
                source: "s1",
                path: "start",
                label: "step 1 · start",
              },
            ],
          },
          {
            key: "title",
            segments: [
              {
                type: "ref",
                raw: "{{trigger.subject}}",
                source: "trigger",
                path: "subject",
                label: "trigger · subject",
              },
            ],
          },
        ],
      },
    ],
  };

  const runs: WorkflowRunView[] = [
    {
      id: "run-1",
      automationName: "Expenses from bank SMS",
      triggerType: "ios.message_received",
      triggerTitle: "Bank SMS arrives",
      status: "completed",
      mode: "auto",
      error: null,
      createdAt: new Date("2026-12-12T09:14:00Z"),
      steps: [
        {
          stepId: "s1",
          type: "ai.extract",
          title: "Extract the amount and merchant",
          status: "done",
          summary: "₹349 at Swiggy",
          error: null,
        },
        {
          stepId: "s2",
          type: "sheets.append",
          title: "Add a row to Expenses",
          status: "done",
          summary: "Row 148 written",
          error: null,
        },
        {
          stepId: "s3",
          type: "push.notify",
          title: "Send a notification",
          status: "done",
          summary: "Notification delivered",
          error: null,
        },
      ],
    },
    {
      id: "run-2",
      automationName: "Star recruiter mail",
      triggerType: "gmail.new_email",
      triggerTitle: "New email arrives",
      status: "stopped",
      mode: "suggest",
      error: null,
      createdAt: new Date("2026-12-12T08:42:00Z"),
      steps: [
        {
          stepId: "s1",
          type: "filter",
          title: "Only interview invitations",
          status: "stopped",
          summary: "Subject did not contain interview",
          error: null,
        },
      ],
    },
  ];

  return (
    <div className="min-h-full bg-background">
      <div className="mx-auto w-full max-w-5xl px-6 pb-28 pt-12 md:pb-12">
        <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
          Design preview, dev only
        </p>
        <h1 className="mt-3 font-display text-5xl tracking-tight">
          The instrument panel
        </h1>
        <p className="mt-3 max-w-xl text-sm text-muted-foreground">
          Fixed data. No sign-in, no database.
        </p>
        <div className="mt-6 max-w-xs">
          <CommandMenuTrigger />
        </div>

        <section className="mt-16">
          <h2 className="border-b border-hairline pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            Landing route map
          </h2>
          <div className="mt-8">
            <LandingRouteMap />
          </div>
        </section>

        <section className="mt-16">
          <h2 className="border-b border-hairline pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            Composer, compiled
          </h2>
          <div className="mt-6 flex flex-col gap-6">
            <div className="relative rounded-lg border border-hairline bg-surface">
              <Textarea
                readOnly
                value="When I get a bank SMS saying debited, log it to my expense sheet and notify me"
                className="min-h-[120px] resize-none border-0 bg-transparent px-4 pb-14 pt-4 pr-16 text-[15px] shadow-none focus-visible:ring-0"
              />
              <span className="absolute bottom-3 right-3 grid size-11 place-items-center rounded-md border border-hairline bg-surface text-muted-foreground">
                <MicIcon strokeWidth={1.5} className="size-4" />
              </span>
              <div className="border-t border-hairline px-4 py-2 font-mono text-[10px] text-muted-foreground">
                92/600 · one or two sentences works best
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex flex-col gap-1.5">
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                  When it matches
                </span>
                <PreviewModePicker initial="approve" />
              </div>
              <Button variant="outline">Test on recent data</Button>
              <Button>Save automation</Button>
            </div>
            <div className="map-grid rounded-md p-5">
              <WorkflowStepList display={expenseWorkflow} />
            </div>
          </div>
        </section>

        <section className="mt-16">
          <h2 className="border-b border-hairline pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            Route line with a filter
          </h2>
          <div className="map-grid mt-6 rounded-md p-5">
            <WorkflowStepList display={recruiterWorkflow} />
          </div>
        </section>

        <section className="mt-16">
          <h2 className="border-b border-hairline pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            Route line with warnings
          </h2>
          <div className="mt-6 flex flex-col gap-4">
            <ul className="flex flex-col gap-1.5 border-l-2 border-pending pl-4 text-sm text-pending">
              <li>The calendar is not connected, so the event may fail.</li>
              <li>Time zone defaults to UTC. Set one on the trigger.</li>
            </ul>
            <div className="map-grid rounded-md p-5">
              <WorkflowStepList display={calendarWorkflow} />
            </div>
          </div>
        </section>

        <section className="mt-16">
          <h2 className="border-b border-hairline pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            Automation list
          </h2>
          <div className="mt-4 flex flex-col">
            <article className="group/card border-b border-hairline py-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-2">
                  <h3 className="font-display text-xl">Expenses from bank SMS</h3>
                  <div className="flex flex-wrap items-center gap-3">
                    <MiniRoute
                      triggerType="ios.message_received"
                      steps={[
                        { type: "ai.extract", sideEffect: false },
                        { type: "sheets.append", sideEffect: true },
                        { type: "push.notify", sideEffect: true },
                      ]}
                      live
                    />
                    <span className="font-mono text-[10px] text-muted-foreground">
                      Bank SMS arrives · 3 steps
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Reads a bank message, writes one row to Expenses and sends a
                    notification.
                  </p>
                </div>
                <PreviewMode index={2} />
              </div>
            </article>
            <article className="group/card border-b border-hairline py-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-2">
                  <h3 className="font-display text-xl">Star recruiter mail</h3>
                  <div className="flex flex-wrap items-center gap-3">
                    <MiniRoute
                      triggerType="gmail.new_email"
                      steps={[
                        { type: "filter", sideEffect: false },
                        { type: "gmail.star", sideEffect: true },
                      ]}
                      live
                    />
                    <span className="font-mono text-[10px] text-muted-foreground">
                      New email arrives · 2 steps
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Stars messages from recruiters when the subject mentions an
                    interview.
                  </p>
                </div>
                <PreviewMode index={0} />
              </div>
            </article>
          </div>
        </section>

        <section className="mt-16">
          <h2 className="border-b border-hairline pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            Activity timeline
          </h2>
          <div className="mt-6">
            <ol className="relative">
              <span
                aria-hidden
                className="absolute bottom-3 left-[76px] top-3 w-px bg-hairline"
              />
              {[
                {
                  time: "09:14",
                  date: "Dec 12",
                  name: "Expenses from bank SMS",
                  action: "Add a row to Expenses",
                  status: "done" as const,
                  reason: "Bank message matched: debited",
                },
                {
                  time: "08:42",
                  date: "Dec 12",
                  name: "Star recruiter mail",
                  action: "Star the message",
                  status: "suggested" as const,
                  reason: "Subject contained interview",
                },
                {
                  time: "07:10",
                  date: "Dec 12",
                  name: "Expenses from bank SMS",
                  action: "Send a notification",
                  status: "failed" as const,
                  reason: "The device was offline",
                },
              ].map((entry) => (
                <li
                  key={`${entry.time}-${entry.action}`}
                  className="grid grid-cols-[52px_24px_minmax(0,1fr)] gap-3 py-4 first:pt-0"
                >
                  <span className="pt-0.5 font-mono text-[11px] text-muted-foreground">
                    {entry.time}
                    <span className="block text-[10px] text-muted-foreground/60">
                      {entry.date}
                    </span>
                  </span>
                  <span className="relative z-[1] mt-1.5 justify-self-center">
                    <span
                      aria-hidden
                      className="block size-2 rounded-full border border-hairline bg-surface"
                    />
                  </span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-sm font-medium">{entry.name}</span>
                      <StatusBadge status={entry.status} />
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {entry.action}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {entry.reason}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="mt-16">
          <h2 className="border-b border-hairline pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            Runs
          </h2>
          <div className="mt-6">
            <RunsList runs={runs} />
          </div>
        </section>

        <section className="mt-16">
          <h2 className="border-b border-hairline pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            Approval ticket
          </h2>
          <article className="mt-6 border-b border-hairline pb-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-pending">
                  Proposed action
                </p>
                <p className="font-display text-xl">Draft a reply to your landlord</p>
                <p className="font-mono text-[10px] text-muted-foreground">
                  Rent reply · s2
                </p>
              </div>
              <span className="font-mono text-[10px] text-muted-foreground">
                2 hours ago
              </span>
            </div>
            <p className="mt-4 border-l border-hairline pl-3 font-mono text-[11px] text-muted-foreground">
              landlord@example.com · Re: broken heater
            </p>
            <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <p className="max-w-xl text-sm text-muted-foreground">
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-foreground">
                  Why{" "}
                </span>
                The message was from your landlord and asked for a repair update.
              </p>
              <div className="flex gap-2">
                <Button>Approve</Button>
                <Button variant="ghost">Reject</Button>
              </div>
            </div>
          </article>
        </section>

        <section className="mt-16">
          <h2 className="border-b border-hairline pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            Spending
          </h2>
          <div className="mt-6 flex flex-col gap-8">
            <div className="flex flex-col gap-1 border-b border-hairline pb-6">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                Total spent
              </span>
              <p className="font-display text-6xl leading-none tracking-[-0.02em] text-signal tabular">
                {spendingTotal}
              </p>
            </div>
            <CategoryBars items={categories} currency="INR" />
            <DailyTrend daily={daily} maxDaily={1290} currency="INR" />
          </div>
        </section>
      </div>
      <MobileTabBar pendingApprovals={3} />
      <CommandPalette />
    </div>
  );
}
