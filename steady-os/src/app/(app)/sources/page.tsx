import { requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { Card, CardBody, CardHeader, CardTitle, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { economics, totals } from "@/lib/metrics/profit";
import { PRESETS, resolveRange } from "@/lib/metrics/range";
import { leadSources } from "@/lib/metrics/sources";
import { inTz, money, requestNow } from "@/lib/server/format";
import { cn } from "@/lib/ui/cn";
import Link from "next/link";
import { RangePicker } from "../dashboard/range-picker";
import { InstallCost, RemoveSpend, SpendForm } from "./client";

export const metadata = { title: "Lead sources" };

export default async function SourcesPage({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string; by?: string }> }) {
  const ctx = await requirePage("marketing.view");
  const sp = await searchParams;
  const loc = ctx.location.id;
  const byCampaign = sp.by === "campaign";

  const data = await withUser(ctx.userId, async (tx) => {
    const { range, label, preset } = await resolveRange(tx, ctx.location.timezone, sp.range, sp.from, sp.to);
    const [rows, [l], entries, known] = await Promise.all([
      leadSources(tx, loc, range, byCampaign),
      tx<{ cost: number | null }[]>`select direct_cost_per_install::float as cost from locations where id = ${loc}`,
      tx<{ id: string; month: string; source: string; campaign: string; amount: number }[]>`
        select id, to_char(month, 'YYYY-MM') as month, source, campaign, amount::float from marketing_spend where location_id = ${loc} order by month desc, amount desc limit 60`,
      tx<{ source: string }[]>`select distinct coalesce(nullif(trim(coalesce(la.first_source, c.source)), ''), 'Unknown') as source
        from contacts c left join lead_attribution la on la.contact_id = c.id
        where c.location_id = ${loc} and c.lifecycle not in ('archived', 'not_lead') order by 1 limit 60`,
    ]);
    return { label, preset, rows, cost: l?.cost ?? null, entries, known: known.map((k) => k.source).filter((s) => s !== "Unknown") };
  });

  const rows = data.rows.map((r) => ({ ...r, ...economics(r, data.cost) })).sort((a, b) => b.profit - a.profit || b.leads - a.leads);
  const sum = totals(data.rows);
  const all = { ...sum, ...economics(sum, data.cost) };
  const scale = Math.max(1, ...rows.map((r) => Math.abs(r.profit)));
  const profitLabel = data.cost === null ? "Left after ads" : "Profit";
  const link = (by: string) => `/sources?${new URLSearchParams([...Object.entries({ range: sp.range, from: sp.from, to: sp.to }).filter((e): e is [string, string] => !!e[1]), ...(by ? [["by", by]] : [])])}`;
  const month = inTz(new Date(requestNow()), ctx.location.timezone, { year: "numeric", month: "2-digit" }).split("/").reverse().join("-");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 [&>div:first-child]:mb-0">
        <PageHeader title="Lead sources" description="Which sources bring paying customers, not just cheap leads." />
        <RangePicker current={data.preset} presets={PRESETS} base={byCampaign ? "/sources?by=campaign" : "/sources"} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat label="Ad spend" value={sum.spend > 0 ? money(sum.spend) : "None entered"} />
        <Stat label={say("Cost per booked water test", ctx.company)} value={money(all.costPerTest)} hint={`${sum.booked} booked from ${sum.leads} leads`} />
        <Stat label="Cost to win a customer" value={money(all.cac)} hint={`${sum.sold} system${sum.sold === 1 ? "" : "s"} sold`} />
        <Stat label={data.cost === null ? "Left after ad spend" : "Profit before overhead"} value={signed(all.profit)} hint={`${money(sum.revenue)} booked revenue`} danger={all.profit < 0} />
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Profit by {byCampaign ? "campaign" : "source"}</CardTitle>
            <p className="text-[12.5px] text-muted">{data.label}. Leads that came in during this period and what they turned into so far.</p>
          </div>
          <nav aria-label="Group by" className="flex rounded-full border p-0.5 text-[12.5px] font-medium">
            {[["", "Source"], ["campaign", "Campaign"]].map(([k, l]) => (
              <Link key={k} href={link(k)} aria-current={(k === "campaign") === byCampaign ? "true" : undefined}
                className={cn("rounded-full px-3 py-1", (k === "campaign") === byCampaign ? "bg-primary text-primary-foreground" : "text-muted hover:text-foreground")}>{l}</Link>
            ))}
          </nav>
        </CardHeader>
        {rows.length === 0 ? <CardBody><EmptyState title="No leads in this period" body="Pick a longer period, or enter spend below to start tracking cost." /></CardBody> : (
          <>
            <ul className="divide-y border-t md:hidden">
              {rows.map((r) => (
                <li key={`${r.source}|${r.campaign}`} className="px-5 py-3.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate font-medium">{r.source}</span>
                    <span className={cn("tabular font-semibold", r.profit < 0 && "text-danger")}>{signed(r.profit)}</span>
                  </div>
                  {byCampaign && <div className="truncate text-[12.5px] text-muted">{r.campaign ?? "No campaign recorded"}</div>}
                  <Bar value={r.profit} scale={scale} />
                  <div className="tabular mt-1.5 text-[12.5px] text-muted">
                    {r.leads} leads · {r.booked} booked · {r.sold} sold{r.spend > 0 && ` · ${money(r.spend)} spent`}{r.costPerTest !== null && ` · ${money(r.costPerTest)} per test`}
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table>
                <thead><tr>
                  <Th>{byCampaign ? "Source and campaign" : "Source"}</Th>
                  {["Leads", "Booked", "Sold", "Revenue", "Spend", "Per lead", "Per test", "Per customer"].map((h) => <Th key={h} className="text-right">{h}</Th>)}
                  <Th className="w-56 text-right">{profitLabel}</Th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.source}|${r.campaign}`} className="hover:bg-surface-muted/50">
                      <Td><div className="font-medium">{r.source}</div>{byCampaign && <div className="text-[12px] text-muted">{r.campaign ?? "No campaign recorded"}</div>}</Td>
                      <Num>{r.leads}</Num><Num>{r.booked}</Num><Num>{r.sold}</Num><Num>{money(r.revenue)}</Num>
                      <Num>{r.spend > 0 ? money(r.spend) : "—"}</Num><Num>{money(r.costPerLead)}</Num><Num>{money(r.costPerTest)}</Num><Num>{money(r.cac)}</Num>
                      <Td className="text-right"><span className={cn("tabular font-semibold", r.profit < 0 && "text-danger")}>{signed(r.profit)}</span><Bar value={r.profit} scale={scale} /></Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <p className="px-5 py-3 text-[12.5px] text-muted">
              {data.cost === null
                ? "Revenue minus ad spend. Enter what a typical install costs you below to see real profit."
                : `Revenue minus ad spend minus ${money(data.cost)} for each system sold. Overhead is not included.`} Revenue is booked, not collected.
            </p>
          </>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr] [&>*]:min-w-0">
        <Card>
          <CardHeader><CardTitle>Ad spend</CardTitle></CardHeader>
          <CardBody>
            <SpendForm sources={data.known} month={month} />
          </CardBody>
          {data.entries.length > 0 && (
            <ul className="divide-y border-t text-[13.5px]">
              {data.entries.map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-5 py-2">
                  <span className="w-20 shrink-0 text-muted">{new Date(`${e.month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })}</span>
                  <span className="min-w-0 flex-1 truncate">{e.source}{e.campaign && <span className="text-muted"> · {e.campaign}</span>}</span>
                  <span className="tabular font-medium">{money(e.amount)}</span>
                  <RemoveSpend id={e.id} label={`${e.source} ${e.month}`} />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader><CardTitle>Cost of a typical install</CardTitle></CardHeader>
          <CardBody>
            <p className="mb-3 text-[13px] text-muted">Equipment, materials and labor for one system. Used for profit here and in the growth simulator.</p>
            <InstallCost value={data.cost} canEdit={ctx.permissions.has("settings.manage")} />
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

function signed(n: number) {
  return n < 0 ? `-${money(-n)}` : money(n);
}

function Num({ children }: { children: React.ReactNode }) {
  return <Td className="tabular text-right">{children}</Td>;
}

function Stat({ label, value, hint, danger }: { label: string; value: string; hint?: string; danger?: boolean }) {
  return (
    <Card className="p-4 md:p-5">
      <div className="text-[12.5px] font-medium leading-snug text-muted">{label}</div>
      <div className={cn("tabular mt-2 text-[22px] font-semibold leading-none tracking-[-0.03em] md:text-[26px]", danger && "text-danger")}>{value}</div>
      {hint && <div className="mt-2 text-[12px] text-muted">{hint}</div>}
    </Card>
  );
}

/** Length shows the size of the profit; the number beside it always carries the sign. */
function Bar({ value, scale }: { value: number; scale: number }) {
  return (
    <span className="mt-1.5 block h-1.5 overflow-hidden rounded-r bg-surface-muted" aria-hidden>
      <span className={cn("block h-full rounded-r", value < 0 ? "bg-danger" : "bg-primary")} style={{ width: `${(Math.abs(value) / scale) * 100}%` }} />
    </span>
  );
}
