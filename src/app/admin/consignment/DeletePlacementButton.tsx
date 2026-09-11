"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deletePlacementAction } from "./actions";

/**
 * Deleting a placement is deliberate: one click arms, a second confirms, and
 * the label names what goes rather than asking a generic "are you sure?".
 */
export function DeletePlacementButton({
  placementId,
  label,
  providerId,
}: {
  placementId: number;
  label: string;
  providerId: number;
}) {
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function run() {
    startTransition(async () => {
      setError(null);
      const result = await deletePlacementAction(placementId);
      if ("error" in result) {
        setError(result.error);
        setArmed(false);
        return;
      }
      router.push("/admin/consignment");
      router.refresh();
    });
  }

  if (!armed) {
    return (
      <button
        type="button"
        onClick={() => setArmed(true)}
        className="press rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:border-rose-300 hover:bg-rose-50"
      >
        Delete placement
      </button>
    );
  }

  return (
    <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3">
      <p className="text-sm font-semibold text-rose-900">
        Delete {label}? This cannot be undone.
      </p>
      <p className="mt-1 text-xs text-rose-800">
        The Clients order is not touched and can be imported again.
      </p>
      {error ? <p className="mt-2 text-xs font-semibold text-rose-900">{error}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={run}
          className="press rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-50 disabled:active:scale-100"
        >
          {pending ? "Deleting…" : "Yes, delete it"}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setArmed(false);
            setError(null);
          }}
          className="press rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
