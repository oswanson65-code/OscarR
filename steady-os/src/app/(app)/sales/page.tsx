import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/context";
import { sheetsFor } from "@/lib/nav/items";
import { withSystem, withUser } from "@/lib/db";
import { here } from "@/lib/hq/data";
import type { Data, Status } from "@/lib/hq/types";
import { SalesCall, type Answer, type Price } from "@/components/hq/sales-call";

export const metadata = { title: "Live sales call" };

export default async function Sales({ searchParams }: { searchParams: Promise<{ go?: string }> }) {
  const ctx = await requirePage("hq.view");
  if (!sheetsFor(ctx.roles).sales) redirect("/forbidden");
  const d = await withUser(ctx.userId, async (tx) => {
    const rows = await tx<{ id: string; slug: string; kind: string; title: string; body: string; summary: string; data: Data; status: Status; related: { slug: string; title: string }[] | null }[]>`
      select i.id, i.slug, i.kind, i.title, i.body, i.summary, i.data, i.status,
        (select jsonb_agg(jsonb_build_object('slug', t.slug, 'title', t.title) order by k.position) from hq_links k join hq_items t on t.id = k.to_id where k.from_id = i.id and t.kind in ('lesson', 'sop', 'guide', 'video') and t.status <> 'archived') as related
      from hq_items i where ${here(tx, ctx)} and i.status <> 'archived' and (i.kind in ('answer', 'product') or (i.kind = 'script' and i.department = 'sales')) order by i.title`;
    return { rows };
  });
  // The price book sits with the older money screens, which reps can't open. Only the customer's price comes out, never a cost.
  const quotes = ctx.roles.some((r) => ["owner", "executive_admin", "general_manager", "location_manager", "sales_rep", "appointment_setter", "customer_service"].includes(r));
  const prices = !quotes ? null : await withSystem((tx) => tx<Price[]>`select id, name, description, category, price::float as price from price_book_items where location_id = ${ctx.location.id} and active order by category, name`);
  return <SalesCall
    answers={d.rows.filter((r) => r.kind === "answer") as Answer[]}
    scripts={Object.fromEntries(d.rows.filter((r) => r.kind === "script").map((r) => [r.slug, { title: r.title, body: r.body, status: r.status, slug: r.slug }]))}
    products={Object.fromEntries(d.rows.filter((r) => r.kind === "product" && r.data.id).map((r) => [r.data.id!, { slug: r.slug, title: r.title, explain: r.data.explain ?? r.summary, status: r.status, specs: r.data.specs ?? [], best: r.data.best ?? "", limits: r.data.limits ?? [], install: r.data.install ?? [], upkeep: r.data.upkeep ?? [], category: r.data.category ?? "" }]))}
    prices={prices} rep={ctx.fullName?.split(" ")[0] ?? ""} edit={ctx.permissions.has("hq.edit")} start={(await searchParams).go} />;
}
