"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { setPriceFrom, removePrice } from "@/lib/pricing";
import { money2 } from "@/lib/format";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function back(params: string, note: string, key: "msg" | "error") {
  redirect(`/admin/processed?stage=FULFILLED&${params}&${key}=${encodeURIComponent(note)}`);
}

/** Set what a model sold for on a given day — and every day after it. */
export async function setDayPriceAction(formData: FormData) {
  const me = await requireAdmin();
  const model = String(formData.get("model") ?? "").trim().toUpperCase();
  const day = String(formData.get("day") ?? "").trim();
  const price = Number(formData.get("price") ?? NaN);
  const params = String(formData.get("params") ?? "p=day");

  if (!model || !DAY.test(day)) back(params, "Something was missing — try again.", "error");
  if (!Number.isFinite(price) || price < 0) back(params, "Enter a price of zero or more.", "error");

  const { delta } = await setPriceFrom(model, day, price, me.id);

  revalidatePath("/admin/processed");
  revalidatePath("/admin/finance");
  revalidatePath("/admin");

  const moved = delta === 0 ? "" : ` Sales ${delta > 0 ? "up" : "down"} ${money2(Math.abs(delta))}.`;
  back(
    params,
    `${model} is ${money2(price)} from ${day} onward, until you change it again.${moved}`,
    "msg"
  );
}

/** Undo a price change; that stretch falls back to the price before it. */
export async function clearDayPriceAction(formData: FormData) {
  await requireAdmin();
  const model = String(formData.get("model") ?? "").trim().toUpperCase();
  const day = String(formData.get("day") ?? "").trim();
  const params = String(formData.get("params") ?? "p=day");
  if (!model || !DAY.test(day)) back(params, "Something was missing — try again.", "error");

  await removePrice(model, day);
  revalidatePath("/admin/processed");
  revalidatePath("/admin/finance");
  revalidatePath("/admin");
  back(params, `Price change on ${day} removed for ${model}.`, "msg");
}
