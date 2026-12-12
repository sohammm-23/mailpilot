import { cn } from "cn";

/**
 * The wordmark: serif italic type next to a tiny route-node glyph.
 * No gradients, no icon tile.
 */
export function Wordmark({
  className,
  textClassName,
}: {
  className?: string;
  textClassName?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <svg
        viewBox="0 0 20 20"
        aria-hidden
        className="size-5 shrink-0 text-signal"
        fill="none"
      >
        <path
          d="M5.5 4.5v11"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M5.5 9.5h5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="5.5" cy="4.5" r="2" fill="currentColor" />
        <circle
          cx="5.5"
          cy="15.5"
          r="1.8"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <circle
          cx="14"
          cy="9.5"
          r="1.6"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      </svg>
      <span
        className={cn(
          "font-display text-[1.15rem] italic leading-none tracking-tight text-foreground",
          textClassName,
        )}
      >
        mailpilot
      </span>
    </span>
  );
}
