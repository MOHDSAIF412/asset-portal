"use client";
import { useEffect } from "react";

/**
 * React 19 clears a form after every server action, including one that came back with errors,
 * so people lost everything they typed when one field was wrong. This keeps the form as it was
 * whenever it is showing an error; after a successful save it still clears as normal.
 */
export function KeepFormOnError() {
  useEffect(() => {
    const onReset = (e: Event) => {
      const form = e.target;
      if (form instanceof HTMLFormElement && form.querySelector('[aria-invalid="true"], [role="alert"], [data-form-error]')) e.preventDefault();
    };
    document.addEventListener("reset", onReset, true);
    return () => document.removeEventListener("reset", onReset, true);
  }, []);
  return null;
}
