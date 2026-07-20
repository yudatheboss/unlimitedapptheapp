"use client";

import { useRouter } from "next/navigation";

function apply(router: ReturnType<typeof useRouter>, param: string, value: string) {
  const u = new URL(window.location.href);
  if (value) u.searchParams.set(param, value);
  else u.searchParams.delete(param);
  u.searchParams.delete("page");
  router.push(u.pathname + "?" + u.searchParams.toString());
}

const cls =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-sky-500 focus:outline-none";

/** Select that applies its filter on change — no Apply button needed. */
export function NavSelect({
  param,
  value,
  options,
  allLabel,
}: {
  param: string;
  value: string;
  options: { value: string; label: string }[];
  allLabel: string;
}) {
  const router = useRouter();
  return (
    <select value={value} onChange={(e) => apply(router, param, e.target.value)} className={cls}>
      <option value="">{allLabel}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Date input that applies on change. */
export function NavDate({ param, value }: { param: string; value: string }) {
  const router = useRouter();
  return (
    <input
      type="date"
      value={value}
      onChange={(e) => apply(router, param, e.target.value)}
      className={cls}
    />
  );
}
