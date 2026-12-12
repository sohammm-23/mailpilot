"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { ArrowRightIcon } from "lucide-react";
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
import { ModeSegmented } from "@/components/automations/mode-segmented";
import { WorkflowStepList } from "@/components/automations/workflow-step-list";
import { MicButton } from "@/components/voice/mic-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceActive, setVoiceActive] = useState(false);

  const textRef = useRef(text);
  const dictationRef = useRef<{ base: string } | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    textRef.current = text;
  }, [text]);

  // The command palette and "New automation" link point here.
  useEffect(() => {
    function focusComposer() {
      if (window.location.hash === "#new-automation") {
        composerRef.current?.focus();
      }
    }
    focusComposer();
    window.addEventListener("hashchange", focusComposer);
    return () => window.removeEventListener("hashchange", focusComposer);
  }, []);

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
    setVoiceError(null);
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
        setError("Could not reach the server. Try again.");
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
        setDryRunError("Could not reach the server. Try again.");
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
        toast.error("Could not save the automation. Try again.");
      }
    });
  }

  const remaining = MAX_LENGTH - text.length;
  const busy = isCompiling || isTesting || isSaving || voiceActive;
  const micDisabled = isCompiling || isTesting || isSaving;

  return (
    <section
      id="new-automation"
      aria-labelledby="new-automation-heading"
      className="scroll-mt-24"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="new-automation-heading"
          className="font-display text-3xl tracking-tight sm:text-4xl"
        >
          New automation
        </h2>
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
          Compile · test · save
        </span>
      </div>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
        Describe what should happen in one or two sentences. You see every step
        and can test it on recent data before saving.
      </p>

      <div className="relative mt-5 rounded-lg border border-hairline bg-surface transition-colors duration-150 focus-within:border-signal/50">
        <Label htmlFor="automation-text" className="sr-only">
          What should mailpilot do?
        </Label>
        <Textarea
          ref={composerRef}
          id="automation-text"
          value={text}
          onChange={(event) => handleTextChange(event.target.value)}
          maxLength={MAX_LENGTH}
          rows={5}
          placeholder="When I get a bank SMS saying debited, log it to my expense sheet"
          disabled={busy}
          aria-describedby="automation-text-count"
          className="min-h-[136px] resize-y border-0 bg-transparent px-4 pb-16 pt-4 pr-16 text-base leading-relaxed shadow-none sm:text-sm focus-visible:border-transparent focus-visible:ring-0 md:text-sm"
        />
        <div className="absolute bottom-3 right-3">
          <MicButton
            embedded
            onTranscript={handleTranscript}
            onSessionStart={handleVoiceStart}
            onActivityChange={setVoiceActive}
            onError={setVoiceError}
            disabled={micDisabled}
          />
        </div>
        <div
          id="automation-text-count"
          className="flex items-center justify-between gap-2 border-t border-hairline px-4 py-2 text-[11px] text-muted-foreground"
        >
          <span>One or two sentences works best.</span>
          <span className={remaining < 60 ? "text-pending" : undefined}>
            {text.length}/{MAX_LENGTH}
          </span>
        </div>
      </div>

      {voiceNotice ? (
        <p className="mt-2 text-xs text-pending" role="status">
          {voiceNotice}
        </p>
      ) : null}
      {voiceError ? (
        <p className="mt-2 text-xs text-destructive" role="alert">
          {voiceError}
        </p>
      ) : null}

      <div className="mt-4 flex flex-col gap-2">
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
          Try an example
        </span>
        <ul className="flex flex-col items-start gap-0.5">
          {EXAMPLES.map((example) => (
            <li key={example}>
              <button
                type="button"
                onClick={() => handleTextChange(example)}
                disabled={busy}
                className="link-underline min-h-11 py-1 text-left text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground disabled:opacity-50"
              >
                {example}
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-6">
        <Button
          type="button"
          onClick={handleCompile}
          disabled={busy || text.trim().length === 0}
          className="h-11 px-4"
        >
          {isCompiling ? "Reading your rule…" : "Create workflow"}
          <ArrowRightIcon />
        </Button>
      </div>

      {error ? (
        <p
          role="alert"
          className="mt-4 border-l-2 border-destructive pl-3 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}

      {needsInfo ? (
        <div className="mt-5 border-l-2 border-pending pl-4">
          <p className="text-sm font-medium">{needsInfo}</p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex w-full max-w-md flex-col gap-1.5">
              <Label
                htmlFor="automation-answer"
                className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground"
              >
                Your answer
              </Label>
              <Input
                id="automation-answer"
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                placeholder="Type the missing detail"
                disabled={busy}
                className="border-0 border-b border-hairline bg-transparent px-0 focus-visible:border-signal focus-visible:ring-0"
              />
            </div>
            <Button
              type="button"
              onClick={handleContinue}
              disabled={busy || answer.trim().length === 0}
              className="h-11 sm:h-9"
            >
              {isCompiling ? "Re-reading…" : "Continue"}
            </Button>
          </div>
        </div>
      ) : null}

      {unsupported ? (
        <div className="mt-5 border-l-2 border-destructive pl-4">
          <p className="text-sm text-destructive">{unsupported}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            See what mailpilot can automate today, or try wording it differently.
          </p>
          <Link
            href="/integrations"
            className="link-underline mt-2 inline-block text-sm font-medium text-foreground"
          >
            What can I automate?
          </Link>
        </div>
      ) : null}

      {preview ? (
        <div className="rise-in mt-8 flex flex-col gap-6 border-t border-hairline pt-6">
          <div className="flex flex-col gap-1.5">
            <Label
              htmlFor="automation-name"
              className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground"
            >
              Name
            </Label>
            <Input
              id="automation-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              disabled={busy}
              className="h-11 border-0 border-b border-hairline bg-transparent px-0 text-base font-medium focus-visible:border-signal focus-visible:ring-0"
            />
          </div>

          <div className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              What it will do
            </span>
            <p className="max-w-2xl text-sm leading-relaxed">
              {preview.description}
            </p>
          </div>

          {preview.warnings.length > 0 ? (
            <ul className="flex flex-col gap-1.5 border-l-2 border-pending pl-4 text-sm text-pending">
              {preview.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}

          <div className="map-grid rounded-md p-4 sm:p-5">
            <WorkflowStepList display={preview.display} />
          </div>

          <div className="flex flex-col gap-4 border-t border-hairline pt-5 sm:flex-row sm:flex-wrap sm:items-end">
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                When it matches
              </span>
              <ModeSegmented
                value={mode as "suggest" | "approve" | "auto"}
                onChange={(next) => setMode(next)}
                disabled={busy}
                label="When it matches"
              />
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={handleDryRun}
              disabled={busy}
              className="h-11 sm:h-9"
            >
              {isTesting ? "Testing…" : "Test on recent data"}
            </Button>

            <Button
              type="button"
              onClick={handleSave}
              disabled={busy || name.trim().length === 0}
              className="h-11 sm:h-9"
            >
              {isSaving ? "Saving…" : "Save automation"}
            </Button>
          </div>

          <p className="text-xs leading-relaxed text-muted-foreground">
            Suggest logs what it would do. Ask first waits for your approval.
            Auto does it. Every action is logged and can be undone.
          </p>

          {dryRunError ? (
            <p role="alert" className="text-sm text-destructive">
              {dryRunError}
            </p>
          ) : null}

          {dryRun ? <DryRunResults result={dryRun} /> : null}
        </div>
      ) : null}

      <p className="mt-8 border-t border-hairline pt-3 text-xs text-muted-foreground">
        Nothing runs until you save and enable the automation.
      </p>
    </section>
  );
}

function DryRunResults({ result }: { result: DryRunResult }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-3 text-sm">
        <span className="font-mono text-xs tabular">
          {result.matches.length} of {result.scanned} matched
        </span>
        <span className="text-xs text-muted-foreground">
          Nothing was changed. This is only a test.
        </span>
      </div>

      {result.message ? (
        <p className="border-l border-hairline pl-3 text-sm text-muted-foreground">
          {result.message}
        </p>
      ) : null}

      {result.skipped > 0 ? (
        <p className="border-l-2 border-pending pl-3 text-xs text-pending">
          {result.skipped} event{result.skipped === 1 ? "" : "s"} could not be
          checked (the AI check failed or hit a quota limit).
        </p>
      ) : null}

      {!result.message && result.matches.length === 0 ? (
        <p className="border-l border-hairline pl-3 text-sm text-muted-foreground">
          No matches in the recent data we scanned. Try different wording, or
          save it and let it run on new events.
        </p>
      ) : null}

      {result.matches.length > 0 ? (
        <div className="overflow-x-auto">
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
                    <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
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
