"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { SparklesIcon, WandSparklesIcon } from "lucide-react";
import { toast } from "sonner";

import {
  compileAutomationAction,
  dryRunAutomationAction,
  saveAutomationAction,
} from "@/app/(dashboard)/automations/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import type {
  CompileForUserResult,
  DryRunResult,
} from "@/lib/pipeline/services";

const MAX_LENGTH = 500;

const EXAMPLES = [
  "Star emails from recruiters about interviews",
  "Archive newsletters from news@example.com",
  "Label invoices from Stripe as Finance and archive them",
  "Send me a Telegram summary when I get a meeting invite",
] as const;

const MODE_ITEMS = {
  suggest: "Suggest",
  approve: "Ask first",
  auto: "Auto",
} as const;

type Mode = keyof typeof MODE_ITEMS;
type Preview = Extract<CompileForUserResult, { ok: true }>;

function defaultName(text: string): string {
  const firstSentence = text.trim().split(/[.!?]/)[0] ?? text;
  return firstSentence.length > 60
    ? `${firstSentence.slice(0, 57).trimEnd()}…`
    : firstSentence;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function NewAutomationForm() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Mode>("suggest");
  const [dryRun, setDryRun] = useState<DryRunResult | null>(null);
  const [dryRunError, setDryRunError] = useState<string | null>(null);

  const [isCompiling, startCompile] = useTransition();
  const [isTesting, startTest] = useTransition();
  const [isSaving, startSave] = useTransition();

  function resetPreview() {
    setPreview(null);
    setDryRun(null);
    setDryRunError(null);
    setError(null);
  }

  function handleTextChange(value: string) {
    setText(value.slice(0, MAX_LENGTH));
    if (preview) resetPreview();
  }

  function handleCompile() {
    if (isCompiling) return;
    const trimmed = text.trim();
    if (!trimmed) {
      setError("Describe what this automation should do.");
      return;
    }

    startCompile(async () => {
      setError(null);
      setPreview(null);
      setDryRun(null);
      setDryRunError(null);

      try {
        const result = await compileAutomationAction({ text: trimmed });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        if (!result.data.ok) {
          setError(result.data.error);
          return;
        }

        setPreview(result.data);
        setName(result.data.name ?? defaultName(trimmed));
      } catch {
        setError("Could not reach the server. Please try again.");
      }
    });
  }

  function handleDryRun() {
    if (!preview || isTesting) return;

    startTest(async () => {
      setDryRunError(null);
      try {
        const result = await dryRunAutomationAction({ rule: preview.rule });
        if (!result.ok) {
          setDryRunError(result.error);
          return;
        }
        setDryRun(result.data);
      } catch {
        setDryRunError("Could not reach the server. Please try again.");
      }
    });
  }

  function handleSave() {
    if (!preview || isSaving) return;

    startSave(async () => {
      try {
        const result = await saveAutomationAction({
          name,
          sourceText: text,
          rule: preview.rule,
          mode,
        });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }

        toast.success("Automation saved and enabled");
        setText("");
        setName("");
        setMode("suggest");
        resetPreview();
        router.refresh();
      } catch {
        toast.error("Could not save the automation. Please try again.");
      }
    });
  }

  const remaining = MAX_LENGTH - text.length;
  const busy = isCompiling || isTesting || isSaving;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <WandSparklesIcon className="size-4" />
          New automation
        </CardTitle>
        <CardDescription>
          Describe the rule in plain English. We compile it to a safe rule, then
          you can test it on your last 25 emails before saving.
        </CardDescription>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="automation-text">What should mailpilot do?</Label>
          <Textarea
            id="automation-text"
            value={text}
            onChange={(event) => handleTextChange(event.target.value)}
            maxLength={MAX_LENGTH}
            rows={3}
            placeholder="Star emails from recruiters about interviews"
            disabled={busy}
            aria-describedby="automation-text-count"
          />
          <div
            id="automation-text-count"
            className="flex justify-between gap-2 text-xs text-muted-foreground"
          >
            <span>One sentence works best.</span>
            <span className={remaining < 50 ? "text-amber-600" : undefined}>
              {text.length}/{MAX_LENGTH}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            Try an example
          </span>
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((example) => (
              <Button
                key={example}
                type="button"
                variant="outline"
                size="sm"
                className="h-auto max-w-full justify-start py-1 text-left text-xs whitespace-normal"
                onClick={() => handleTextChange(example)}
                disabled={busy}
              >
                {example}
              </Button>
            ))}
          </div>
        </div>

        <div>
          <Button
            type="button"
            onClick={handleCompile}
            disabled={busy || text.trim().length === 0}
          >
            <SparklesIcon />
            {isCompiling ? "Reading your rule…" : "Create"}
          </Button>
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}

        {preview ? (
          <div className="flex flex-col gap-4 rounded-xl border border-border/70 bg-muted/30 p-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="automation-name">Name</Label>
              <Input
                id="automation-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
                disabled={busy}
              />
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">
                What it will do
              </span>
              <p className="text-sm">{preview.description}</p>
            </div>

            {preview.warnings.length > 0 ? (
              <ul className="flex flex-col gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
                {preview.warnings.map((warning) => (
                  <li key={warning}>⚠ {warning}</li>
                ))}
              </ul>
            ) : null}

            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="automation-mode">When it matches</Label>
                <Select
                  items={MODE_ITEMS}
                  value={mode}
                  onValueChange={(value) => {
                    if (value) setMode(value);
                  }}
                  disabled={busy}
                >
                  <SelectTrigger id="automation-mode" className="w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="suggest">Suggest</SelectItem>
                    <SelectItem value="approve">Ask first</SelectItem>
                    <SelectItem value="auto">Auto</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={handleDryRun}
                disabled={busy}
              >
                {isTesting ? "Testing…" : "Test on my last 25 emails"}
              </Button>

              <Button
                type="button"
                onClick={handleSave}
                disabled={busy || name.trim().length === 0}
              >
                {isSaving ? "Saving…" : "Save automation"}
              </Button>
            </div>

            <p className="text-xs text-muted-foreground">
              Suggest only logs what it would do · Ask first waits for your
              approval · Auto does it.
            </p>

            {dryRunError ? (
              <p
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {dryRunError}
              </p>
            ) : null}

            {dryRun ? <DryRunResults result={dryRun} /> : null}
          </div>
        ) : null}
      </CardContent>

      <CardFooter className="border-t text-xs text-muted-foreground">
        Nothing runs until you save and enable the automation. Every action can
        be undone from the Activity page.
      </CardFooter>
    </Card>
  );
}

function DryRunResults({ result }: { result: DryRunResult }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary">
          {result.matches.length} of {result.scanned} emails matched
        </Badge>
        <span className="text-xs text-muted-foreground">
          Nothing was changed — this is only a test.
        </span>
      </div>

      {result.skipped > 0 ? (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          {result.skipped} email{result.skipped === 1 ? "" : "s"} could not be
          checked (the AI check failed or hit a quota limit).
        </p>
      ) : null}

      {result.matches.length === 0 ? (
        <p className="rounded-lg border border-border/70 bg-background px-3 py-4 text-sm text-muted-foreground">
          No matches in your last {result.scanned || 25} emails. Try wording the
          rule a little differently, or save it and let it run on new mail.
        </p>
      ) : (
        <div className="max-h-80 overflow-y-auto rounded-lg border border-border/70 bg-background">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>From</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Why it matched</TableHead>
                <TableHead>What it would do</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.matches.map((match) => (
                <TableRow key={match.gmailId}>
                  <TableCell className="max-w-40 truncate" title={match.from}>
                    {match.from || "Unknown sender"}
                  </TableCell>
                  <TableCell
                    className="max-w-56 truncate whitespace-normal"
                    title={match.subject}
                  >
                    {match.subject || "(no subject)"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {formatDate(match.receivedAt)}
                  </TableCell>
                  <TableCell className="max-w-56 whitespace-normal text-xs text-muted-foreground">
                    {match.reasons.join(" · ")}
                  </TableCell>
                  <TableCell className="max-w-48 whitespace-normal text-xs">
                    {match.actions.join(", ")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
