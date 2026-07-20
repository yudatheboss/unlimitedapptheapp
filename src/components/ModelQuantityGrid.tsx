import type { CatalogModel } from "@/lib/types";

/** "How many of each came in?" — one number box per catalog model. */
export function ModelQuantityGrid({ catalog }: { catalog: CatalogModel[] }) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {catalog.map((m) => (
        <label
          key={m.model_number}
          className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 focus-within:border-sky-400"
        >
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{m.item_name}</span>
            <span className="block font-mono text-xs text-slate-400">{m.model_number}</span>
          </span>
          <input
            type="number"
            name={`qty_${m.model_number}`}
            min="0"
            placeholder="0"
            className="w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-right text-sm focus:border-sky-500 focus:outline-none"
          />
        </label>
      ))}
    </div>
  );
}
