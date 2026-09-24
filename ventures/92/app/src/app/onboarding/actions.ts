"use server";

import { redirect } from "next/navigation";
import { db, logEvent, nowIso } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { back, str } from "@/lib/forms";

const BASES = {
  individual: ["income", "net_worth", "license"],
  entity: ["entity_assets", "entity_owners"],
} as const;

/**
 * Record an investor's accreditation attestation. Each submission is a new
 * row; nothing earlier is replaced. An admin reviews it before any deal is
 * visible.
 */
export async function submitAccreditationAction(fd: FormData) {
  const me = await requireUser();
  if (me.role !== "investor") redirect("/admin");
  if (me.standing === "approved") redirect("/portfolio");
  if (me.standing === "suspended") back("/onboarding", "This account is suspended. Contact us.");

  const [typeRaw, basis = ""] = str(fd, "choice").split(":");
  const type = typeRaw as "individual" | "entity";
  const entityName = str(fd, "entity_name", 200);
  const detail = str(fd, "detail", 1000);
  const attested = str(fd, "attested") === "yes";

  if (!Object.hasOwn(BASES, type)) back("/onboarding", "Choose whether you are investing as a person or an entity.");
  if (!(BASES[type] as readonly string[]).includes(basis)) back("/onboarding", "Choose the basis you qualify under.");
  if (type === "entity" && !entityName) back("/onboarding", "Enter the entity's legal name.");
  if (!attested) back("/onboarding", "Confirm the attestation to continue.");

  const conn = await db();
  await conn.tx(async (c) => {
    await c.run(
      `INSERT INTO accreditations (user_id, investor_type, entity_name, basis, detail, attested, submitted_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
      [me.id, type, type === "entity" ? entityName : null, basis, detail || null, nowIso()]
    );
    await logEvent(c, { actor: me.id, kind: "accreditation_submitted", subject: me.id, detail: `${type} / ${basis}` });
  });
  redirect("/onboarding");
}
