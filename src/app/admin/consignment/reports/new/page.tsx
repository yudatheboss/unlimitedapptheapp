import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { storageConfigured } from "@/lib/storage";
import { Card } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { listSellers } from "@/lib/consignment";
import { ReportUpload } from "../../ReportUpload";

export const dynamic = "force-dynamic";

export default async function NewReportPage({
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
      <PageHead
        back={{ href: "/admin/consignment", label: "Consignment" }}
        title="Sales report"
      />
      {!writable ? (
        <p className="text-sm text-slate-500">View only.</p>
      ) : (
        <Card>
          <ReportUpload
            sellers={sellers}
            defaultSellerId={seller ? Number(seller) : null}
            canUpload={storageConfigured()}
          />
        </Card>
      )}
    </div>
  );
}
