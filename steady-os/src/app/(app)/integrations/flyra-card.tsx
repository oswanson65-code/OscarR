import { formatDistanceToNow } from "date-fns";
import { Check, Minus } from "lucide-react";
import { Badge, Card, CardBody, CardHeader, CardTitle } from "@/components/ui/basic";
import type { AppContext } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { PART_NAMES, PARTS } from "@/lib/flyra/sync";
import { FlyraControls, FlyraKeyForm } from "./flyra-forms";

const STATUS = { connected: ["Connected", "success"], error: ["Last refresh failed", "warning"], needs_reconnect: ["Needs a new key", "danger"] } as const;

export async function FlyraCard({ ctx }: { ctx: AppContext }) {
  const loc = ctx.location.id;
  const { conn, counts, running, bill } = await withUser(ctx.userId, async (tx) => {
    const [conn] = await tx<{ id: string; status: string; scopes: string[]; last_success_at: Date | null; last_error: string | null }[]>`
      select id, status::text, scopes, last_success_at, last_error from integration_connections where provider = 'flyra' and location_id = ${loc}`;
    if (!conn || conn.status === "disconnected") return { conn: null, counts: null, running: false, bill: null };
    const [counts] = await tx<Record<string, number>[]>`select (select count(*) from ghl_users where location_id = ${loc} and flyra_id is not null)::int as employees,
      (select count(*) from contacts where location_id = ${loc} and flyra_customer_id is not null)::int as customers, (select count(*) from contacts where location_id = ${loc} and flyra_lead_id is not null)::int as leads,
      (select count(*) from work_orders where location_id = ${loc} and flyra_id is not null)::int as jobs, (select count(*) from estimates where location_id = ${loc} and flyra_id is not null)::int as estimates,
      (select count(*) from invoices where location_id = ${loc} and flyra_id is not null)::int as invoices, (select count(*) from conversations where location_id = ${loc} and flyra_id is not null)::int as conversations`;
    const [run] = await tx<{ running: boolean }[]>`select finished_at is null and started_at > now() - interval '5 minutes' as running from sync_runs where connection_id = ${conn.id} order by started_at desc limit 1`;
    const [bill] = await tx<{ error: string | null }[]>`select error from sync_runs where connection_id = ${conn.id} and entity = ${PART_NAMES.invoices} and finished_at is not null order by started_at desc limit 1`;
    return { conn, counts, running: !!run?.running, bill: bill?.error ?? null };
  });
  const on = conn?.status === "connected" || conn?.status === "error";
  const [label, tone] = conn ? STATUS[conn.status as keyof typeof STATUS] ?? ["Not connected", "neutral"] : (["Not connected", "neutral"] as const);
  return (
    <Card id="flyra">
      <CardHeader>
        <div><CardTitle>Flyra</CardTitle><p className="text-[12.5px] text-muted">Customers, leads, jobs, estimates, invoices and texts, so nothing is typed twice.</p></div>
        <Badge tone={tone}>{label}</Badge>
      </CardHeader>
      <CardBody className="grid gap-5 md:grid-cols-2">
        {on && conn && counts ? (
          <>
            <div>
              <ul className="space-y-1.5 text-[13.5px]">
                {PARTS.map((p) => {
                  const ok = conn.scopes.includes(p);
                  return <li key={p} className="flex items-center gap-2">{ok ? <Check className="size-4 text-success" aria-label="Working" /> : <Minus className="size-4 text-muted" aria-label="Off" />}
                    <span className="flex-1">{PART_NAMES[p]}</span><span className="tabular text-muted">{ok ? counts[p].toLocaleString("en-US") : p === "invoices" && bill ? "Not shown" : "The key can't read this"}</span></li>;
                })}
              </ul>
              {conn.scopes.length < PARTS.length && <p className="mt-3 text-[12.5px] text-muted">To add the missing ones, open Flyra, go to Settings, Developer, and switch them on for the {ctx.company.product} key. Then press Refresh now.</p>}
            </div>
            <div className="space-y-3 text-[13px]">
              <p className="text-muted">{running ? "Bringing in records now…" : conn.last_success_at ? `Up to date as of ${formatDistanceToNow(conn.last_success_at)} ago. It refreshes by itself while people use the app.` : "The first records are on their way."}</p>
              {conn.status === "error" && conn.last_error && <p role="alert" className="rounded-xl bg-warning/10 px-3 py-2 text-warning">{conn.last_error}</p>}
              {bill && <p className="rounded-xl bg-warning/10 px-3 py-2 text-warning">{bill}</p>}
              <FlyraControls />
            </div>
          </>
        ) : (
          <>
            <ol className="list-decimal space-y-2 pl-5 text-[13.5px]">
              <li><a className="text-primary hover:underline" href="https://app.flyra.io/developer" target="_blank" rel="noreferrer">Open the Developer page in Flyra</a>. Sign in as an admin if it asks.</li>
              <li>Create a new API key and name it {ctx.company.product}.</li>
              <li>Turn on read and write for Customers, Leads, Jobs, Estimates and Invoices, read for Employees, and read and send for text messages. Leave everything else off.</li>
              <li>Copy the key. Flyra shows it only once.</li>
              <li>Paste it here and press Connect.</li>
            </ol>
            <div className="space-y-2">
              {conn?.status === "needs_reconnect" && <p role="alert" className="rounded-xl bg-danger/10 px-3 py-2 text-[13px] text-danger">Flyra stopped accepting the old key. Make a new one and paste it here.</p>}
              <FlyraKeyForm />
              <p className="text-[12.5px] text-muted">The key is tested, then stored encrypted. Nobody can read it back, and it never leaves the server except to talk to Flyra.</p>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
