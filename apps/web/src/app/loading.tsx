export default function Loading() {
  return (
    <main
      id="main-content"
      role="status"
      aria-label="Loading page"
      className="mx-auto w-full max-w-[1280px] px-4 py-12 sm:px-6 lg:px-8"
    >
      <div className="space-y-6">
        <div className="h-8 w-48 rounded-[var(--radius-sm)] bg-panel-alt motion-safe:animate-pulse" />
        <div className="h-4 w-full max-w-xl rounded-[var(--radius-sm)] bg-panel-alt motion-safe:animate-pulse" />
        <div className="grid gap-5 md:grid-cols-3">
          <div className="h-36 rounded-[var(--radius-card)] border border-line bg-panel motion-safe:animate-pulse" />
          <div className="h-36 rounded-[var(--radius-card)] border border-line bg-panel motion-safe:animate-pulse" />
          <div className="h-36 rounded-[var(--radius-card)] border border-line bg-panel motion-safe:animate-pulse" />
        </div>
      </div>
      <span className="sr-only">Loading content...</span>
    </main>
  );
}
