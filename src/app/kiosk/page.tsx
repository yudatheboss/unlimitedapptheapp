import { db } from "@/lib/db";
import type { CatalogModel } from "@/lib/types";
import { currentKiosk, capabilitiesOf } from "@/lib/kiosk";
import { kioskSignInAction } from "./actions";
import { KioskStation } from "./KioskStation";

export const dynamic = "force-dynamic";

/**
 * The labelling station.
 *
 * Deliberately outside `/admin`: this is not a person's screen and it never
 * shows the admin navigation. It signs in as itself, with its own code, and can
 * do exactly what an admin has granted it.
 */
export default async function KioskPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const kiosk = await currentKiosk();

  if (!kiosk) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6">
        <form action={kioskSignInAction} className="w-full max-w-sm">
          <h1 className="text-2xl font-bold text-white">Labelling station</h1>
          <p className="mt-1 text-sm text-slate-400">
            Sign this station in once. It stays signed in.
          </p>
          <input
            name="username"
            autoFocus
            autoCapitalize="none"
            autoComplete="username"
            placeholder="Username"
            className="mt-4 w-full rounded-xl border-2 border-slate-700 bg-slate-900 px-4 py-4 text-lg text-white focus:border-sky-500 focus:outline-none"
          />
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            placeholder="Password"
            className="mt-2 w-full rounded-xl border-2 border-slate-700 bg-slate-900 px-4 py-4 text-lg text-white focus:border-sky-500 focus:outline-none"
          />
          {error && (
            <p className="mt-2 text-sm font-semibold text-red-400">
              That does not match a station that is switched on.
            </p>
          )}
          <button className="mt-3 w-full rounded-xl bg-sky-600 px-4 py-4 text-lg font-bold text-white">
            Start
          </button>
        </form>
      </div>
    );
  }

  const conn = await db();
  const catalog = await conn.all<CatalogModel>(
    "SELECT * FROM catalog ORDER BY item_name, model_number"
  );
  const trucks = await conn.all<{ id: number; name: string }>(
    "SELECT id, name FROM shipments WHERE closed_at IS NULL ORDER BY id DESC"
  );

  return (
    <KioskStation
      kioskName={kiosk.name}
      capabilities={capabilitiesOf(kiosk)}
      catalog={catalog}
      trucks={trucks}
    />
  );
}
