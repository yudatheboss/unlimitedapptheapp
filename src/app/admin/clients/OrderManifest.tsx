"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { attachOrderManifestAction, signOrderUploadAction } from "./actions";

/**
 * The manifest slot on one order.
 *
 * An order already carries an invoice: what was sold, and for how much. The
 * manifest answers a different question — which pallet each machine went on —
 * and the owner wants both reachable from the same row. Owner, 31 Aug 2026:
 * *"it should be just a separate input where we could attach a second PDF to
 * the order."* So that is what it is, and nothing more.
 *
 * The file goes **straight to storage** on a signed URL rather than through the
 * server action. A PDF over 4.5MB dies inside Vercel's request ceiling with no
 * error at all, which is exactly how expense invoices used to fail silently.
 * A manifest is a pallet list and can easily be a big scan.
 */
export function OrderManifest({
  buyerId,
  performedAt,
  manifestId,
  manifestName,
}: {
  buyerId: number;
  performedAt: string;
  /** The manifest already filed against this order, if there is one. */
  manifestId: number | null;
  manifestName: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File | null) {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const signed = await signOrderUploadAction(file.name);
      if ("error" in signed) throw new Error(signed.error);
      const put = await fetch(signed.url, {
        method: "PUT",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!put.ok) throw new Error("The file would not upload.");
      const res = await attachOrderManifestAction({
        buyerId,
        performedAt,
        file: { path: signed.path, name: file.name, type: file.type, size: file.size },
      });
      if ("error" in res) throw new Error(res.error);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The manifest was not attached.");
    } finally {
      setBusy(false);
    }
  }

  if (manifestId) {
    return (
      <a
        href={`/api/invoices/${manifestId}`}
        target="_blank"
        rel="noopener noreferrer"
        className="press text-[11px] font-semibold text-sky-700 hover:underline"
        title={manifestName ?? undefined}
      >
        Manifest →
      </a>
    );
  }

  return (
    <span className="inline-flex items-center gap-1">
      <label className="press cursor-pointer rounded px-1 text-[11px] font-semibold text-slate-400 hover:bg-sky-50 hover:text-sky-700">
        {busy ? "Attaching…" : "+ Manifest"}
        <input
          type="file"
          accept="application/pdf,image/*"
          className="hidden"
          disabled={busy}
          onChange={(e) => upload(e.target.files?.[0] ?? null)}
        />
      </label>
      {error && <span className="text-[11px] text-red-600">{error}</span>}
    </span>
  );
}
