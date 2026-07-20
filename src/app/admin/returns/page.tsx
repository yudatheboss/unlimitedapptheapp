import { redirect } from "next/navigation";

/** Returns now live inside Inventory (Returns track). */
export default function ReturnsPage() {
  redirect("/admin/inventory?track=returns");
}
