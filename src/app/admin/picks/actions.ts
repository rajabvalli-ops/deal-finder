"use server";

import { revalidatePath } from "next/cache";
import { pickActionSchema, pickFormSchema } from "@/lib/validation/picks";
import { requireRole } from "@/server/auth";
import { picks } from "@/server/services/picks";
import { backTo, formObject } from "../_lib/redirect";

export async function createPick(formData: FormData): Promise<void> {
  const actor = await requireRole("EDITOR", "/admin/picks");
  const parsed = pickFormSchema.safeParse(formObject(formData));
  if (!parsed.success) {
    const priced = parsed.error.issues.some((i) => i.message.startsWith("Leave prices out"));
    backTo(null, "/admin/picks", { error: priced ? "PRICE_IN_PICK" : "INVALID_PICK" });
  }
  const result = await picks.create({ actor, input: parsed.data, now: new Date() });
  revalidatePath("/", "layout");
  backTo(null, "/admin/picks", result.ok ? { notice: "created" } : { error: result.error });
}

export async function pickAction(formData: FormData): Promise<void> {
  const actor = await requireRole("EDITOR", "/admin/picks");
  const parsed = pickActionSchema.safeParse(formObject(formData));
  if (!parsed.success) backTo(null, "/admin/picks", { error: "INVALID_INPUT" });
  const result = await picks.change({ actor, ...parsed.data, now: new Date() });
  revalidatePath("/", "layout");
  backTo(null, "/admin/picks", result.ok ? { notice: "saved" } : { error: result.error });
}
