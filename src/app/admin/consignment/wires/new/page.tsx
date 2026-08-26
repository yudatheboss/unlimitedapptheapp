import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { storageConfigured } from "@/lib/storage";
import { Card } from "@/components/ui";
import { listSellers } from "@/lib/consignment";
import { WireForm } from "../../WireForm";

export const dynamic = "force-dynamic";

export default async function NewWirePage({
  searchParams,
}: {
  searchParams: Promise<{ seller?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { seller } = await searchParams;
  const sellers = await listSellers();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/consignment" className="text-xs text-sky-700 hover:underline">← Consignment</Link>
        <h1 className="text-xl font-bold">Incoming wire</h1>
      </div>
      {!writable ? (
        <p className="text-sm text-slate-500">View only.</p>
      ) : (
        <Card>
          <WireForm
            sellers={sellers}
            defaultSellerId={seller ? Number(seller) : null}
            canUpload={storageConfigured()}
          />
        </Card>
      )}
    </div>
  );
}
