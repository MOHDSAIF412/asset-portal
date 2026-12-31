"use client";
import { useEffect } from "react";
import { unstable_isUnrecognizedActionError, usePathname } from "next/navigation";

/** Time to read the notice before the sign-in page reloads. */
const RELOAD_MS = 2000;

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  // A page opened before an update sends form actions that the new version doesn't know. Trying again keeps the
  // old page, so only a reload helps.
  const outdated = error.name === "ChunkLoadError" || unstable_isUnrecognizedActionError(error);
  // Signing in loses nothing, so that page reloads by itself. Elsewhere the person must first read that their change wasn't saved.
  const signingIn = usePathname().startsWith("/login") && unstable_isUnrecognizedActionError(error);
  useEffect(() => {
    if (!signingIn) return;
    const t = setTimeout(() => window.location.reload(), RELOAD_MS);
    return () => clearTimeout(t);
  }, [signingIn]);

  const [title, text] = signingIn
    ? ["The portal was updated", "This page is reloading. Then sign in again."]
    : outdated
      ? ["The portal was updated", "This page was open during the update, so your last change wasn't saved. Reload the page and enter it again."]
      : ["Something went wrong", "The error has been logged on the server. Try again, and tell your administrator if it keeps happening."];
  return (
    <main className="flex min-h-[50vh] flex-col items-center justify-center gap-3 p-6 text-center" role="alert">
      <p className="text-lg font-semibold">{title}</p>
      <p className="text-sm text-muted">{text}</p>
      <button onClick={outdated ? () => window.location.reload() : reset} className="rounded-md border border-line px-3 py-1.5 text-sm">
        {outdated ? "Reload" : "Try again"}
      </button>
    </main>
  );
}
