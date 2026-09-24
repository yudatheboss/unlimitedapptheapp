import { requireAdmin } from "@/lib/auth";
import { Flash, PageHead } from "@/components/ui";
import { createDealAction } from "../../actions";
import { DealForm } from "../DealForm";

export default async function NewDeal({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireAdmin();
  const { error } = await searchParams;
  return (
    <div className="max-w-3xl">
      <PageHead title="New deal" sub="Saved as a draft. Investors see it only after you open it." />
      <Flash error={error} />
      <div className="card p-5 sm:p-6">
        <DealForm action={createDealAction} submit="Create draft" />
      </div>
    </div>
  );
}
