import { formatDateTime } from "@/lib/format";
import { adminReads } from "@/server/services/admin";
import { picks } from "@/server/services/picks";
import { ActionMessages } from "../_lib/messages";
import { param, type SearchParams } from "../_lib/params";
import { createPick, pickAction } from "./actions";

export const metadata = { title: "Spotted on Amazon" };

const field = "mt-1 block w-full rounded-md border border-line bg-surface px-2 py-1";
const button = "rounded-md border border-line px-3 py-1 font-medium hover:border-brand-600";

export default async function AdminPicksPage({ searchParams }: { searchParams: SearchParams }) {
  const [sp, list, categories] = await Promise.all([
    searchParams,
    picks.listForAdmin(),
    adminReads.listCategories(),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Spotted on Amazon</h1>
      <ActionMessages notice={param(sp, "notice")} error={param(sp, "error")} />
      <p className="max-w-prose text-sm text-ink-muted">
        Link to Amazon products with your Associates tag before the Creators API is available. Picks
        show no price or picture — Amazon only allows prices and images that come from its API — so
        don&apos;t type any prices or discounts. Only needs AMAZON_ASSOCIATE_TAG.
      </p>

      <section aria-labelledby="add-heading" className="space-y-3">
        <h2 id="add-heading" className="text-lg font-semibold">
          Add a pick
        </h2>
        <form action={createPick} className="grid gap-3 text-sm sm:grid-cols-2">
          <label className="block sm:col-span-2">
            Amazon product link or ASIN
            <input
              name="product"
              required
              maxLength={2000}
              placeholder="https://www.amazon.co.uk/dp/B0ABCDEF12"
              className={field}
            />
          </label>
          <label className="block sm:col-span-2">
            Title
            <input
              name="title"
              required
              minLength={3}
              maxLength={120}
              placeholder="Ninja dual-zone air fryer"
              className={field}
            />
          </label>
          <label className="block sm:col-span-2">
            Why it&apos;s worth a look (optional, no prices)
            <input
              name="note"
              maxLength={280}
              placeholder="Lightning deal on right now — usually sells out"
              className={field}
            />
          </label>
          <label className="block">
            Category (optional)
            <select name="categoryId" className={field} defaultValue="">
              <option value="">None</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              className="rounded-md bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700"
            >
              Add pick
            </button>
          </div>
        </form>
      </section>

      <section aria-labelledby="list-heading" className="space-y-3">
        <h2 id="list-heading" className="text-lg font-semibold">
          All picks ({list.length})
        </h2>
        {list.length === 0 ? (
          <p className="text-sm text-ink-muted">No picks yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-ink-muted">
                <tr>
                  <th className="py-2 pr-4 font-medium">Pick</th>
                  <th className="py-2 pr-4 font-medium">Added</th>
                  <th className="py-2 pr-4 font-medium">Clicks</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className="border-t border-line align-top">
                    <td className="py-2 pr-4">
                      <span className="block font-medium">{p.title}</span>
                      {p.note ? <span className="block text-xs">{p.note}</span> : null}
                      <a
                        href={p.amazonUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-brand-600 hover:underline"
                      >
                        {p.asin}
                      </a>
                      {p.categoryName ? (
                        <span className="text-xs text-ink-muted"> · {p.categoryName}</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-4 whitespace-nowrap">{formatDateTime(p.createdAt)}</td>
                    <td className="py-2 pr-4 tabular-nums">{p.clicks}</td>
                    <td className="py-2 pr-4">{p.status === "LIVE" ? "Live" : "Hidden"}</td>
                    <td className="py-2 pr-4">
                      <div className="flex flex-wrap gap-2">
                        {p.tweetUrl && p.status === "LIVE" ? (
                          <a
                            href={p.tweetUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={button}
                          >
                            Tweet this
                          </a>
                        ) : null}
                        <form action={pickAction}>
                          <input type="hidden" name="pickId" value={p.id} />
                          <input
                            type="hidden"
                            name="action"
                            value={p.status === "LIVE" ? "hide" : "show"}
                          />
                          <button type="submit" className={button}>
                            {p.status === "LIVE" ? "Hide" : "Show"}
                          </button>
                        </form>
                        <form action={pickAction}>
                          <input type="hidden" name="pickId" value={p.id} />
                          <input type="hidden" name="action" value="delete" />
                          <button type="submit" className={`${button} text-red-700`}>
                            Delete
                          </button>
                        </form>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
