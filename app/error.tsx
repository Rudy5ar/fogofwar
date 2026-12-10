"use client";

export default function ErrorBoundary({ reset }: { error: Error; reset: () => void }) {
  const clearAndReload = () => {
    try {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith("sf:")) localStorage.removeItem(k);
      }
    } catch {
      // Ignore storage access failures in private mode.
    }
    location.reload();
  };

  return (
    <main className="main">
      <div className="notice" role="alert">
        <h1 className="notice-title">Something went wrong</h1>
        <p>The page hit an unexpected error while rendering the schedule.</p>
        <div className="picker-foot">
          <button type="button" className="btn gold" onClick={reset}>
            Try again
          </button>
          <button type="button" className="btn" onClick={clearAndReload}>
            Reset saved preferences
          </button>
        </div>
      </div>
    </main>
  );
}
