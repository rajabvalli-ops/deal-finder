import { z } from "zod";
import { mentionsPrice } from "../picks";
import { asinFrom } from "./amazon";

// Admin input for "Spotted on Amazon" picks.

const NO_PRICE = "Leave prices out: Amazon only allows prices that come from its API.";

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

export const pickFormSchema = z.object({
  /** An ASIN or an amazon.co.uk product link. */
  product: z
    .string()
    .trim()
    .max(2000)
    .transform((v, ctx) => {
      const asin = asinFrom(v);
      if (!asin) {
        ctx.addIssue({ code: "custom", message: "Not an ASIN or amazon.co.uk product link" });
        return z.NEVER;
      }
      return asin;
    }),
  title: z
    .string()
    .trim()
    .min(3)
    .max(120)
    .refine((v) => !mentionsPrice(v), NO_PRICE),
  note: optional(280).refine((v) => v === null || !mentionsPrice(v), NO_PRICE),
  categoryId: optional(40),
});

export type PickInput = z.output<typeof pickFormSchema>;

export const pickActionSchema = z.object({
  pickId: z.string().min(1).max(40),
  action: z.enum(["hide", "show", "delete"]),
});
