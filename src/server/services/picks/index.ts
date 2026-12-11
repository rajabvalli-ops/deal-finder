import "server-only";
import { siteUrlFromEnv } from "@/lib/site";
import { db } from "@/server/db/client";
import { createPicksService } from "./picks.service";

export type { PickView } from "./picks.service";

export const picks = createPicksService(db, {
  env: process.env,
  siteUrl: siteUrlFromEnv(process.env) ?? "http://localhost:3000",
});
