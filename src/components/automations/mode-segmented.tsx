"use client";

import { cn } from "cn";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export const MODE_OPTIONS = [
  { value: "suggest", label: "Suggest" },
  { value: "approve", label: "Ask first" },
  { value: "auto", label: "Auto" },
] as const;

export type AutomationMode = (typeof MODE_OPTIONS)[number]["value"];

/**
 * Mode picker: three settings on one rail, with a sliding indicator so the
 * change reads as movement rather than three separate buttons.
 */
export function ModeSegmented({
  value,
  onChange,
  disabled = false,
  label = "Mode",
  className,
}: {
  value: AutomationMode;
  onChange: (value: AutomationMode) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  const index = Math.max(
    0,
    MODE_OPTIONS.findIndex((option) => option.value === value),
  );

  return (
    <div
      className={cn(
        "relative inline-flex rounded-md border border-hairline bg-muted p-0.5",
        className,
      )}
    >
      <span
        aria-hidden
        className="indicator-slide absolute inset-y-0.5 left-0.5 w-[calc((100%-4px)/3)] rounded-[5px] border border-hairline bg-surface"
        style={{ transform: `translateX(${index * 100}%)` }}
      />
      <ToggleGroup
        aria-label={label}
        value={[value]}
        onValueChange={(next) => {
          const selected = next[0];
          if (selected) onChange(selected as AutomationMode);
        }}
        disabled={disabled}
        spacing={0}
        className="relative z-[1] gap-0"
      >
        {MODE_OPTIONS.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            className="h-11 min-w-[74px] rounded-[5px] px-2 text-xs text-muted-foreground aria-pressed:bg-transparent aria-pressed:text-foreground data-pressed:bg-transparent data-pressed:text-foreground sm:h-7"
          >
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
