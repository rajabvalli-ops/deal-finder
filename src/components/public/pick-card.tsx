import Link from "next/link";
import { OUTBOUND_REL, outboundHref } from "@/lib/outbound";
import { timeAgo } from "@/lib/voucher-price";

export type PickCardData = {
  title: string;
  note: string | null;
  createdAt: Date;
  retailerName: string;
  category: { slug: string; name: string } | null;
  linkCode: string;
};

/**
 * A "Spotted on Amazon" pick: no price or picture (Amazon only allows prices and images from
 * its API), just what it is, why it's worth a look, and a tagged link to check the price.
 */
export function PickCard({ pick, now }: { pick: PickCardData; now: Date }) {
  return (
    <article className="flex h-full flex-col gap-2 rounded-lg border border-line p-4">
      <p className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full bg-frame-900 px-2 py-0.5 font-bold text-lime-400">
          🔎 Spotted
        </span>
        <span className="text-ink-muted">
          {pick.retailerName} · {timeAgo(pick.createdAt, now)}
        </span>
        {pick.category ? (
          <Link
            href={`/categories/${pick.category.slug}`}
            className="text-brand-600 hover:underline"
          >
            {pick.category.name}
          </Link>
        ) : null}
      </p>
      <h3 className="font-semibold">{pick.title}</h3>
      {pick.note ? <p className="text-sm text-ink-muted">{pick.note}</p> : null}
      <a
        href={outboundHref(pick.linkCode, { placement: "pick" })}
        rel={OUTBOUND_REL}
        className="mt-auto inline-flex items-center justify-center rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700"
      >
        See today&apos;s price at {pick.retailerName}{" "}
        <span aria-hidden="true" className="ml-2">
          ↗
        </span>
      </a>
    </article>
  );
}

export function PickGrid({ picks, now }: { picks: (PickCardData & { id: string })[]; now: Date }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {picks.map((p) => (
        <li key={p.id}>
          <PickCard pick={p} now={now} />
        </li>
      ))}
    </ul>
  );
}
