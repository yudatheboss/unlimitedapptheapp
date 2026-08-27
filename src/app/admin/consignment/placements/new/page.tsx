import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { storageConfigured } from "@/lib/storage";
import { Card } from "@/components/ui";
import { existingConsignmentMoves, listProviders, listSellers } from "@/lib/consignment";
import { PlacementForm } from "../../PlacementForm";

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
  const existingMoves = await existingConsignmentMoves(scope);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/consignment" className="text-xs text-sky-700 hover:underline">← Consignment</Link>
        <h1 className="text-xl font-bold">New placement</h1>
      </div>
      {!writable ? (
        <p className="text-sm text-slate-500">View only.</p>
      ) : sellers.length === 0 ? (
        <p className="text-sm text-slate-600">
          Add the seller as a client first.{" "}
          <Link href="/admin/clients" className="font-semibold text-sky-700 hover:underline">Clients</Link>
        </p>
      ) : (
        <Card>
          <PlacementForm
            sellers={sellers}
            providers={providers}
            existingMoves={existingMoves}
            defaultProviderId={provider ? Number(provider) : null}
            canUpload={storageConfigured()}
          />
        </Card>
      )}
    </div>
  );
}
