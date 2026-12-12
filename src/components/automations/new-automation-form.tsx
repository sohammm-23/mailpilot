"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { SparklesIcon, WandSparklesIcon } from "lucide-react";
import { toast } from "sonner";

import {
  compileAutomationAction,
  dryRunAutomationAction,
  saveAutomationAction,
} from "@/app/(dashboard)/automations/actions";
import {
  MAX_AUTOMATION_TEXT_LENGTH,
  type AutomationModeInput,
} from "@/app/(dashboard)/automations/schema";
import type { CompilePreview } from "@/app/(dashboard)/automations/display";
import { WorkflowStepList } from "@/components/automations/workflow-step-list";
import { MicButton } from "@/components/voice/mic-button";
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
import type { DryRunResult } from "@/lib/pipeline/services";
import { mergeTranscript } from "@/lib/voice/transcript";

const MAX_LENGTH = MAX_AUTOMATION_TEXT_LENGTH;

const EXAMPLES = [
  "Star emails from recruiters about interviews",
  "Archive newsletters from news@example.com",
  "Add meeting invites to my calendar",
  "Draft a polite reply to emails from my landlord",
] as const;

const MODE_ITEMS = {
  suggest: "Suggest",
  approve: "Ask first",
  auto: "Auto",
} as const;

type Mode = AutomationModeInput;
type Preview = CompilePreview;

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

export function NewAutomationForm({ initialText = "" }: { initialText?: string }) {
  const router = useRouter();
  const [text, setText] = useState(initialText.slice(0, MAX_LENGTH));
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [needsInfo, setNeedsInfo] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [unsupported, setUnsupported] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Mode>("suggest");
  const [dryRun, setDryRun] = useState<DryRunResult | null>(null);
  const [dryRunError, setDryRunError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [voiceActive, setVoiceActive] = useState(false);

  const textRef = useRef(text);
  const dictationRef = useRef<{ base: string } | null>(null);

  useEffect(() => {
    textRef.current = text;
  }, [text]);

  const [isCompiling, startCompile] = useTransition();
  const [isTesting, startTest] = useTransition();
  const [isSaving, startSave] = useTransition();

  function resetResult() {
    setPreview(null);
    setNeedsInfo(null);
    setAnswer("");
    setUnsupported(null);
    setDryRun(null);
    setDryRunError(null);
  }

  function handleTextChange(value: string) {
    setText(value.slice(0, MAX_LENGTH));
    resetResult();
    setError(null);
  }

  /**
   * Capture the prompt as it was before this voice session started, so
   * interim updates replace the previous preview instead of stacking up.
   */
  function handleVoiceStart() {
    dictationRef.current = { base: textRef.current };
    setVoiceNotice(null);
  }

  function handleTranscript(
    spoken: string,
    opts: { final: boolean },
  ) {
    const chunk = spoken.trim();
    if (!chunk) return;

    const base = dictationRef.current?.base ?? textRef.current;
    const merged = mergeTranscript(base, chunk, MAX_LENGTH);

    textRef.current = merged.text;
    setText(merged.text);
    setVoiceNotice(
      merged.truncated
        ? `Transcript trimmed to fit ${MAX_LENGTH} characters.`
        : null,
    );
    setError(null);
    resetResult();

    // After the final event the base is no longer needed: a new session
    // captures a fresh base from the updated prompt.
    if (opts.final) dictationRef.current = null;
  }

  function runCompile(source: string) {
    const trimmed = source.trim();
    if (!trimmed) {
      setError("Describe what this automation should do.");
      return;
    }

    startCompile(async () => {
      setError(null);
      resetResult();

      try {
        const result = await compileAutomationAction({ text: trimmed });
        if (!result.ok) {
          setError(result.error);
          return;
        }

        const data = result.data;
        if (!data.ok) {
          if (data.needsInfo) {
            setNeedsInfo(data.error);
          } else {
            setUnsupported(data.error);
          }
          return;
        }

        setPreview(data);
        setName(data.name ?? defaultName(trimmed));
      } catch {
        setError("Could not reach the server. Please try again.");
      }
    });
  }

  function handleCompile() {
    if (isCompiling) return;
    runCompile(text);
  }

  function handleContinue() {
    if (isCompiling) return;
    const addition = answer.trim();
    if (!addition) return;

    const combined = `${text.trim()}\n${addition}`.slice(0, MAX_LENGTH);
    setText(combined);
    runCompile(combined);
  }

  function handleDryRun() {
    if (!preview || isTesting) return;

    startTest(async () => {
      setDryRunError(null);
      try {
        const result = await dryRunAutomationAction({ workflow: preview.workflow });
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
          sourceText: text.trim(),
          workflow: preview.workflow,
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
        resetResult();
        router.refresh();
      } catch {
        toast.error("Could not save the automation. Please try again.");
      }
    });
  }

  const remaining = MAX_LENGTH - text.length;
  const busy = isCompiling || isTesting || isSaving || voiceActive;
  const micDisabled = isCompiling || isTesting || isSaving;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <WandSparklesIcon className="size-4" />
          New automation
        </CardTitle>
        <CardDescription>
          Describe what should happen in plain English. We compile it into a
          workflow, show you each step, and let you test it on recent data before
          saving.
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
            rows={4}
            placeholder="When I get a bank SMS saying debited, log it to my expense sheet"
            disabled={busy}
            aria-describedby="automation-text-count"
          />
          <MicButton
            onTranscript={handleTranscript}
            onSessionStart={handleVoiceStart}
            onActivityChange={setVoiceActive}
            disabled={micDisabled}
          />
          {voiceNotice ? (
            <p className="text-xs text-amber-600" role="status">
              {voiceNotice}
            </p>
          ) : null}
          <div
            id="automation-text-count"
            className="flex justify-between gap-2 text-xs text-muted-foreground"
          >
            <span>One or two sentences works best.</span>
            <span className={remaining < 60 ? "text-amber-600" : undefined}>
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

        {needsInfo ? (
          <div className="flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
            <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
              {needsInfo}
            </p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="automation-answer">Your answer</Label>
              <Input
                id="automation-answer"
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                placeholder="Type the missing detail"
                disabled={busy}
              />
            </div>
            <div>
              <Button
                type="button"
                onClick={handleContinue}
                disabled={busy || answer.trim().length === 0}
              >
                {isCompiling ? "Re-reading…" : "Continue"}
              </Button>
            </div>
          </div>
        ) : null}

        {unsupported ? (
          <div className="flex flex-col gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-4">
            <p className="text-sm text-destructive">{unsupported}</p>
            <p className="text-xs text-muted-foreground">
              See what mailpilot can automate today, or try wording it
              differently.
            </p>
            <div>
              <Link
                href="/integrations"
                className="text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                What can I automate? →
              </Link>
            </div>
          </div>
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

            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                The steps
              </span>
              <WorkflowStepList display={preview.display} />
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="automation-mode">When it matches</Label>
                <Select
                  items={MODE_ITEMS}
                  value={mode}
                  onValueChange={(value) => {
                    if (value) setMode(value as Mode);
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
                {isTesting ? "Testing…" : "Test on recent data"}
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
              approval · Auto does it. Every action is logged and can be undone.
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
          {result.matches.length} of {result.scanned} events matched
        </Badge>
        <span className="text-xs text-muted-foreground">
          Nothing was changed — this is only a test.
        </span>
      </div>

      {result.message ? (
        <p className="rounded-lg border border-border/70 bg-background px-3 py-4 text-sm text-muted-foreground">
          {result.message}
        </p>
      ) : null}

      {result.skipped > 0 ? (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          {result.skipped} event{result.skipped === 1 ? "" : "s"} could not be
          checked (the AI check failed or hit a quota limit).
        </p>
      ) : null}

      {!result.message && result.matches.length === 0 ? (
        <p className="rounded-lg border border-border/70 bg-background px-3 py-4 text-sm text-muted-foreground">
          No matches in the recent data we scanned. Try wording the rule a
          little differently, or save it and let it run on new events.
        </p>
      ) : null}

      {result.matches.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-border/70 bg-background">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>What triggered it</TableHead>
                <TableHead>When</TableHead>
                <TableHead>What would happen</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.matches.map((match) => {
                const happened = [...match.reasons, ...match.actions];
                return (
                  <TableRow key={match.gmailId}>
                    <TableCell className="max-w-64 whitespace-normal">
                      <p className="font-medium">
                        {match.subject || match.from || "Recent event"}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {match.subject && match.from
                          ? match.from
                          : `event ${match.gmailId}`}
                      </p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatDate(match.receivedAt)}
                    </TableCell>
                    <TableCell className="max-w-72 whitespace-normal text-xs">
                      {happened.length > 0 ? (
                        <ol className="flex list-decimal flex-col gap-1 pl-4">
                          {happened.map((line, index) => (
                            <li key={`${match.gmailId}-${index}`}>{line}</li>
                          ))}
                        </ol>
                      ) : (
                        <span className="text-muted-foreground">
                          matched, no steps ran
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </div>
  );
}
