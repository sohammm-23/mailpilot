"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  removeLlmKeyAction,
  saveLlmSettingsAction,
} from "@/app/(dashboard)/settings/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { LlmProvider } from "@/lib/queries/settings";

type Provider = LlmProvider;

const PROVIDER_ITEMS: Record<Provider, string> = {
  default: "Default free AI",
  gemini: "Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic",
  groq: "Groq",
  openrouter: "OpenRouter",
  ollama: "Ollama",
};

type ProviderMeta = {
  modelPlaceholder: string;
  keyPlaceholder: string;
  needsKey: boolean;
  needsBaseUrl: boolean;
  baseUrlPlaceholder: string;
};

const PROVIDER_META: Record<Provider, ProviderMeta> = {
  default: {
    modelPlaceholder: "",
    keyPlaceholder: "",
    needsKey: false,
    needsBaseUrl: false,
    baseUrlPlaceholder: "",
  },
  gemini: {
    modelPlaceholder: "gemini-2.5-flash",
    keyPlaceholder: "Google AI Studio API key",
    needsKey: true,
    needsBaseUrl: false,
    baseUrlPlaceholder: "",
  },
  openai: {
    modelPlaceholder: "gpt-4.1-mini",
    keyPlaceholder: "OpenAI API key",
    needsKey: true,
    needsBaseUrl: false,
    baseUrlPlaceholder: "",
  },
  anthropic: {
    modelPlaceholder: "claude-sonnet-4-5",
    keyPlaceholder: "Anthropic API key",
    needsKey: true,
    needsBaseUrl: false,
    baseUrlPlaceholder: "",
  },
  groq: {
    modelPlaceholder: "llama-3.1-8b-instant",
    keyPlaceholder: "Groq API key",
    needsKey: true,
    needsBaseUrl: false,
    baseUrlPlaceholder: "",
  },
  openrouter: {
    modelPlaceholder: "openai/gpt-4.1-mini",
    keyPlaceholder: "OpenRouter API key",
    needsKey: true,
    needsBaseUrl: true,
    baseUrlPlaceholder: "https://openrouter.ai/api/v1",
  },
  ollama: {
    modelPlaceholder: "llama3.1",
    keyPlaceholder: "",
    needsKey: false,
    needsBaseUrl: true,
    baseUrlPlaceholder: "http://localhost:11434",
  },
};

export type LlmSettingsFormProps = {
  provider: Provider;
  model: string | null;
  baseUrl: string | null;
  hasApiKey: boolean;
};

export function LlmSettingsForm({
  provider: initialProvider,
  model: initialModel,
  baseUrl: initialBaseUrl,
  hasApiKey,
}: LlmSettingsFormProps) {
  const router = useRouter();
  const [provider, setProvider] = useState<Provider>(initialProvider);
  const [model, setModel] = useState(initialModel ?? "");
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [isSaving, startSave] = useTransition();
  const [isRemoving, startRemove] = useTransition();

  const meta = PROVIDER_META[provider];
  const busy = isSaving || isRemoving;
  // A key belongs to the provider it was saved for. After switching providers
  // in the form, the old key does not apply until one is entered again.
  const hasKeyForProvider = hasApiKey && provider === initialProvider;

  function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    startSave(async () => {
      try {
        const result = await saveLlmSettingsAction({
          provider,
          model,
          apiKey,
          baseUrl,
        });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        setApiKey("");
        toast.success("AI settings saved");
        router.refresh();
      } catch {
        toast.error("Could not save your settings. Please try again.");
      }
    });
  }

  function handleRemove() {
    if (busy) return;

    startRemove(async () => {
      try {
        const result = await removeLlmKeyAction();
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        setProvider("default");
        setModel("");
        setBaseUrl("");
        setApiKey("");
        toast.success("Key removed — using the default free AI");
        router.refresh();
      } catch {
        toast.error("Could not remove the key. Please try again.");
      }
    });
  }

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="llm-provider">Provider</Label>
        <Select
          items={PROVIDER_ITEMS}
          value={provider}
          onValueChange={(value) => {
            if (value) setProvider(value);
          }}
          disabled={busy}
        >
          <SelectTrigger id="llm-provider" className="w-full sm:w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(PROVIDER_ITEMS) as Provider[]).map((value) => (
              <SelectItem key={value} value={value}>
                {PROVIDER_ITEMS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {provider === "default" ? (
        <p className="text-sm text-muted-foreground">
          mailpilot uses its shared free AI providers (Gemini Flash-Lite, then
          Groq when the free quota runs out). No key needed.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="llm-model">Model (optional)</Label>
            <Input
              id="llm-model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder={meta.modelPlaceholder}
              maxLength={120}
              disabled={busy}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              Leave blank to use the provider&apos;s default model.
            </p>
          </div>

          {meta.needsKey ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="llm-api-key">API key</Label>
                <Badge
                  variant={hasKeyForProvider ? "secondary" : "outline"}
                  className={
                    hasKeyForProvider ? undefined : "text-muted-foreground"
                  }
                >
                  {hasKeyForProvider ? "A key is saved" : "No key saved"}
                </Badge>
              </div>
              <Input
                id="llm-api-key"
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={
                  hasKeyForProvider
                    ? "Leave blank to keep the saved key"
                    : meta.keyPlaceholder
                }
                maxLength={500}
                disabled={busy}
                autoComplete="new-password"
                className="font-mono"
              />
              <p className="text-xs text-muted-foreground">
                Write-only: the key is encrypted and never sent back to your
                browser.
              </p>
            </div>
          ) : null}

          {meta.needsBaseUrl ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="llm-base-url">
                Base URL{provider === "ollama" ? "" : " (optional)"}
              </Label>
              <Input
                id="llm-base-url"
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder={meta.baseUrlPlaceholder}
                maxLength={500}
                disabled={busy}
                autoComplete="url"
                className="font-mono"
              />
              {provider === "ollama" ? (
                <p className="text-xs text-muted-foreground">
                  The address of your local Ollama server.
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {isSaving ? "Saving…" : "Save AI settings"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={handleRemove}
          disabled={busy || (!hasApiKey && provider === "default")}
        >
          {isRemoving ? "Removing…" : "Remove my key"}
        </Button>
      </div>

      <p className="rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        Privacy: the default free AI providers may use your data to improve
        their models. Using your own key avoids that.
      </p>
    </form>
  );
}
