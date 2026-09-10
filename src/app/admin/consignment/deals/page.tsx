import { redirect } from "next/navigation";

/**
 * The deals moved to the front of the section on 10 Sep 2026.
 *
 * Owner: *"When you click the consignment page, you only see the deals."* This
 * stays as a redirect rather than being deleted, because `/admin/consignment/deals`
 * is in the owner's manual, in the build log, and in whatever links and
 * bookmarks people already have. A path that used to work should not start
 * answering "not found".
 */
export default async function DealsMoved() {
  redirect("/admin/consignment");
}
