export default function ApprovalsLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-live="polite">
      <div className="h-8 w-44 animate-pulse rounded-md bg-muted" />
      <div className="h-64 animate-pulse rounded-xl bg-muted/60" />
      <span className="sr-only">Loading approvals…</span>
    </div>
  );
}
