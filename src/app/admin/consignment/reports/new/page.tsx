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
        /* A bare grey `View only.` floating on the page read as a figure that
           had failed to load. Owner, 10 Sep 2026: *"I want things to look
           fucking normal."* A refusal is a state, so it gets the surface and the
           shape of one, and it says what is missing rather than only that
           something is. */
        <div className="pane px-4 py-10 text-center">
          <p className="text-sm font-semibold text-slate-700">View only</p>
          <p className="mx-auto mt-1 max-w-xs text-xs text-slate-500">
            Your account can read sales reports. Uploading a new one needs write access.
          </p>
        </div>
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
