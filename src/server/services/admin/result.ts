export type AdminErrorCode =
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "INVALID_TRANSITION"
  | "CONFLICT"
  | "REASON_REQUIRED"
  | "NOT_EDITABLE"
  | "DUPLICATE"
  | "INVALID_PARENT"
  | "SELF_CHANGE"
  | "LAST_ADMIN"
  | "INVALID_ASINS"
  | "LIMIT_REACHED"
  | "SOCIAL_OFF"
  | "NOT_LIVE"
  | "SOCIAL_FAILED"
  | "WRONG_DEAL"
  | "NO_AMAZON"
  | "TAG_MISSING"
  | "PRICE_IN_PICK"
  | "INVALID_PICK";

export type AdminResult<T = void> = { ok: true; value: T } | { ok: false; error: AdminErrorCode };

export const ok = <T>(value: T): AdminResult<T> => ({ ok: true, value });
export const fail = (error: AdminErrorCode): AdminResult<never> => ({ ok: false, error });

/** Messages shown to admins; keyed by code so no user input is ever reflected. */
export const ADMIN_ERROR_MESSAGES: Record<AdminErrorCode, string> = {
  NOT_FOUND: "That record no longer exists.",
  FORBIDDEN: "You don't have permission to do that.",
  INVALID_TRANSITION: "That action isn't available for this deal's current status.",
  CONFLICT: "Someone else changed this deal first. Reload and try again.",
  REASON_REQUIRED: "Give a reason when rejecting a deal.",
  NOT_EDITABLE: "Finished deals can't be edited.",
  DUPLICATE: "A category with that name already exists.",
  INVALID_PARENT: "That parent category isn't allowed.",
  SELF_CHANGE: "You can't change your own role.",
  LAST_ADMIN: "There must always be at least one admin.",
  INVALID_ASINS:
    "Some entries aren't ASINs or amazon.co.uk product links (short amzn.to links can't be read). Nothing was saved.",
  LIMIT_REACHED: "That's more than this retailer can track. Remove some first.",
  SOCIAL_OFF: "Posting to X isn't set up yet: add the X API keys to the environment.",
  NOT_LIVE: "Only live (published) deals can be posted.",
  WRONG_DEAL: "That deal doesn't exist or is at a different retailer.",
  NO_AMAZON: "There's no Amazon UK retailer, or it's switched off. Check Admin → Retailers.",
  PRICE_IN_PICK:
    "Leave prices and discounts (£, p, %) out of the title and note: Amazon only allows prices that come from its API.",
  INVALID_PICK:
    "Paste an ASIN or an amazon.co.uk product link (short amzn.to links can't be read) and a title of 3–120 characters.",
  TAG_MISSING:
    "Set AMAZON_ASSOCIATE_TAG (your Associates tracking ID, ending in -21) first, so the link earns.",
  SOCIAL_FAILED:
    "It wasn't posted: today's posting limit is used up, X rejected it, or it was already posted. See the X posts list below.",
};

export type Actor = { id: string; role: string };
