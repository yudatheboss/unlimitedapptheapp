import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { storageConfigured } from "@/lib/storage";
import { Card } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { existingConsignmentMoves, listProviders, listSellers } from "@/lib/consignment";
import { PlacementForm } from "../../PlacementForm";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function NewPlacementPage({
  searchParams,
}: {
  searchParams: Promise<{ provider?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { provider } = await searchParams;
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const sellers = await listSellers();
  const providers = await listProviders();
  /* The agreements this invoice could join. Whose goods these are is a question
     about the deal's parties, not about one field on an invoice — the shoes are
     Avi and Isaac 50-50, which no single provider box can say. */
  const deals = (await (await db()).all<{ id: number; name: string }>(
    `SELECT id, name FROM consignment_deals
      WHERE warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
      ORDER BY name`,
    [here.id]
  )).map((d) => ({ id: Number(d.id), name: d.name }));
  const existingMoves = await existingConsignmentMoves(scope);

  return (
    <div className="flex flex-col gap-6">
      <PageHead
        back={{ href: "/admin/consignment", label: "Consignment" }}
        title="New placement"
      />
      {!writable ? (
        <p className="text-sm text-slate-500">View only.</p>
      ) : sellers.length === 0 ? (
        <p className="text-sm text-slate-600">
          Add the seller as a client first.{" "}
          <Link href="/admin/clients" className="press font-semibold text-sky-700 hover:underline">Clients</Link>
        </p>
      ) : (
        <Card>
          <PlacementForm
            sellers={sellers}
            providers={providers}
            existingMoves={existingMoves}
            defaultProviderId={provider ? Number(provider) : null}
            deals={deals}
            canUpload={storageConfigured()}
          />
        </Card>
      )}
    </div>
  );
}
