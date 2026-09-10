import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { storageConfigured } from "@/lib/storage";
import { Card } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { depositAccountLabel, listDepositAccounts, listSellers } from "@/lib/consignment";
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
  const accounts = (await listDepositAccounts()).map((a) => ({ id: a.id, label: depositAccountLabel(a) }));

  return (
    <div className="flex flex-col gap-6">
      <PageHead
        back={{ href: "/admin/consignment", label: "Consignment" }}
        title="Incoming wire"
      />
      {!writable ? (
        <p className="text-sm text-slate-500">View only.</p>
      ) : (
        <Card>
          <WireForm
            sellers={sellers}
            accounts={accounts}
            defaultSellerId={seller ? Number(seller) : null}
            canUpload={storageConfigured()}
          />
        </Card>
      )}
    </div>
  );
}
