import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, Input, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { ago, displayName, money } from "@/lib/server/format";

export const metadata = { title: "Customers" };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string; stage?: string }> }) {
  const ctx = await requirePage("customers.view");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 80);
  const stage = ["lead", "customer", "not_lead", "archived"].includes(sp.stage ?? "") ? sp.stage! : "";
  const like = `%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
  const rows = await withUser(ctx.userId, (tx) => tx<{ id: string; full_name: string | null; email: string | null; phone: string | null; city: string | null; lifecycle: string; dnd: boolean; won: number; updated_at: Date; tags: string[] }[]>`
    select c.id, c.full_name, c.email::text, c.phone, c.city, c.lifecycle, c.dnd, c.updated_at, c.tags,
      coalesce((select sum(monetary_value) from opportunities o where o.contact_id = c.id and o.status = 'won'), 0)::float as won
    from contacts c where c.location_id = ${ctx.location.id}
      and (${stage} = '' or c.lifecycle = ${stage})
      and (${q} = '' or c.full_name ilike ${like} or c.email::text ilike ${like} or c.phone ilike ${like} or c.city ilike ${like})
    order by c.updated_at desc limit 300`);
  return (
    <div>
      <PageHeader title="Customers" description={ctx.company.features.gohighlevel ? say("Everyone in GoHighLevel for this location, with their full history in Steady CRM.", ctx.company) : "Everyone at this location, with their full history."} />
      <form className="mb-3 flex flex-wrap gap-2">
        <Input name="q" defaultValue={q} placeholder="Search name, phone, email or city" className="w-72" aria-label="Search customers" />
        <select name="stage" defaultValue={stage} className="h-9 rounded-md border bg-surface px-2 text-sm" aria-label="Lifecycle">
          <option value="">Everyone</option><option value="lead">Leads</option><option value="customer">Customers</option><option value="not_lead">Not leads</option><option value="archived">Archived</option>
        </select>
        <button className="h-9 rounded-md border px-3 text-sm hover:bg-surface-muted">Apply</button>
      </form>
      {rows.length === 0 ? <EmptyState title="No contacts found" body={ctx.company.features.gohighlevel ? "Contacts sync from GoHighLevel once it is connected." : "Everyone you add as a lead shows up here."} /> : (
        <Card>
          <Table>
            <thead><tr><Th>Name</Th><Th>Contact</Th><Th>City</Th><Th>Status</Th><Th className="text-right">Won value (booked)</Th><Th>Updated</Th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-surface-muted/50">
                  <Td><Link href={`/customers/${r.id}`} className="font-medium hover:underline">{displayName(r)}</Link></Td>
                  <Td className="text-muted">{[r.phone, r.email].filter(Boolean).join(" · ")}</Td>
                  <Td>{r.city ?? "—"}</Td>
                  <Td className="space-x-1"><Badge tone={r.lifecycle === "customer" ? "success" : "neutral"}>{r.lifecycle === "not_lead" ? "not a lead" : r.lifecycle}</Badge>{r.dnd && <Badge tone="danger">Opted out</Badge>}</Td>
                  <Td className="tabular text-right">{r.won ? money(r.won) : "—"}</Td>
                  <Td className="text-muted">{ago(r.updated_at)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  );
}
