"use client";

import { useFormStatus } from "react-dom";
import { btnCls } from "./ui";

/**
 * A submit button that stops working the moment it is pressed.
 *
 * Server actions are not instant, and a button that still looks clickable while
 * one is in flight invites a second click. That is exactly how the client "Dan
 * Heisler" came to exist twice, 1.26 seconds apart.
 *
 * `useFormStatus` reads the pending state of the form this button sits inside,
 * so it has to be its own client component — a button cannot read the status of
 * a form it is not a child of.
 *
 * This is the polite half of the fix. It stops the ordinary impatient click, but
 * it is only in the browser: a retried request or a stale tab would sail past
 * it. The rules that actually hold are in the action and the unique index.
 */
export function SubmitButton({
  children,
  pendingLabel,
  className,
  disabled,
}: {
  children: React.ReactNode;
  /** Shown while the action runs. Defaults to "Saving…". */
  pendingLabel?: string;
  className?: string;
  /** Refuse for a reason of the form's own, on top of the pending guard. */
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending || disabled} className={className ?? btnCls}>
      {pending ? pendingLabel ?? "Saving…" : children}
    </button>
  );
}
