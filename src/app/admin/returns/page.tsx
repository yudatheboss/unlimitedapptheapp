import { redirect } from "next/navigation";

/** Returns are ordinary stock carrying a "came back" date — the Returns lens
 *  on the Inventory page, not a place of their own. */
export default function ReturnsPage() {
  redirect("/admin/inventory?view=returns");
}
