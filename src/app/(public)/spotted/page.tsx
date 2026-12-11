import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/public/breadcrumbs";
import { PickGrid } from "@/components/public/pick-card";
import { picks } from "@/server/services/picks";

export const metadata: Metadata = {
  title: "Spotted on Amazon",
  description: "Products our editors have spotted on Amazon UK — tap through to see today's price.",
};

// Cached for a minute at most; adding or hiding a pick refreshes it at once.
export const revalidate = 60;

export default async function SpottedPage() {
  const now = new Date();
  const list = await picks.listLive();

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ href: "/", label: "Home" }, { label: "Spotted on Amazon" }]} />
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">🔎 Spotted on Amazon</h1>
        <p className="max-w-prose text-ink-muted">
          Things our editors spotted that look worth a look. Prices on Amazon change all the time,
          so tap through to see today&apos;s price.
        </p>
      </div>
      {list.length === 0 ? (
        <p className="rounded-lg border border-line p-6 text-ink-muted">
          Nothing spotted right now. Check back soon.
        </p>
      ) : (
        <PickGrid picks={list} now={now} />
      )}
    </div>
  );
}
