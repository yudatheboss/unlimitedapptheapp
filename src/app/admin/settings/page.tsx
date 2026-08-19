import { redirect } from "next/navigation";

/**
 * **Settings is a section, not a page.**
 *
 * It used to be a form for the company's postal address, with Catalog and Trash
 * reasons as tabs above it — so opening Settings showed you the one thing nobody
 * opens Settings for, and clicking either tab made that form disappear, which
 * read as the page breaking rather than as navigation.
 *
 * There is nothing for a Settings landing page to say that its tabs do not say
 * better, so it does not try. Opening Settings puts you on the catalog, which is
 * what it is nearly always opened for. The company details keep their own tab.
 */
export default function SettingsPage() {
  redirect("/admin/catalog");
}
