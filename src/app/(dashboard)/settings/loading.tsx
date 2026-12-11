export default function SettingsLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-live="polite">
      <div className="h-8 w-40 animate-pulse rounded-md bg-muted" />
      <div className="h-72 animate-pulse rounded-xl bg-muted/60" />
      <div className="h-40 animate-pulse rounded-xl bg-muted/60" />
      <span className="sr-only">Loading settings…</span>
    </div>
  );
}
