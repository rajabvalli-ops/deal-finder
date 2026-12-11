import { revalidatePath } from "next/cache";
import { env } from "@/server/env";
import { isAuthorisedCronRequest, isJobName, runScheduledJob, type JobName } from "@/server/jobs";

/**
 * Jobs that can publish, change or end deals. After they run, the cached public pages are
 * refreshed so a new price error shows on the homepage straight away rather than when the
 * five-minute cache runs out.
 */
const PAGE_CHANGING_JOBS: ReadonlySet<JobName> = new Set([
  "import-catalogue",
  "refresh-prices",
  "detect-deals",
  "expire-deals",
]);

// Jobs process bounded batches; raise this if the hosting plan allows longer functions.
export const maxDuration = 60;

const noStore = { "Cache-Control": "no-store" };

/**
 * Called on a schedule by GitHub Actions (.github/workflows/scheduled-jobs.yml) with
 * `Authorization: Bearer $CRON_SECRET`; any scheduler sending that header works.
 */
export async function GET(request: Request, { params }: { params: Promise<{ job: string }> }) {
  if (!env.CRON_SECRET) {
    return Response.json({ error: "Cron is not configured" }, { status: 503, headers: noStore });
  }
  if (!isAuthorisedCronRequest(request.headers.get("authorization"), env.CRON_SECRET)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  const { job } = await params;
  if (!isJobName(job)) {
    return Response.json({ error: "Unknown job" }, { status: 404, headers: noStore });
  }
  try {
    const report = await runScheduledJob(job);
    console.info(`[cron] ${job}`, JSON.stringify(report));
    if (PAGE_CHANGING_JOBS.has(job)) revalidatePath("/", "layout");
    return Response.json(report, { headers: noStore });
  } catch (error) {
    console.error(`[cron] ${job} failed`, error);
    return Response.json({ job, status: "failed" }, { status: 500, headers: noStore });
  }
}
