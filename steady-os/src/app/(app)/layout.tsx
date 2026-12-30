import { after } from "next/server";
import { getAppContext, requirePage } from "@/lib/auth/context";
import { CREATE, NAV } from "@/lib/nav/items";
import { arrange } from "@/lib/home/kinds";
import type { Metadata } from "next";
import { CompanyProvider } from "@/components/company";
import { FEATURES, say } from "@/lib/company/profile";
import { Shell } from "@/components/shell/shell";
import { withUser } from "@/lib/db";
import { freshenLocation } from "@/lib/jobs/freshen";
import { aiConfigured } from "@/lib/ai/provider";

export async function generateMetadata(): Promise<Metadata> {
  const product = (await getAppContext())?.company.product ?? "Steady CRM";
  return { title: { default: product, template: `%s · ${product}` } };
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requirePage();
  const closed = Object.entries(FEATURES).flatMap(([id, f]) => (f.href && !ctx.company.features[id as keyof typeof FEATURES] ? [f.href as string] : []));
  const nav = NAV.map((g) => ({
    label: g.label,
    items: g.items.filter((i) => (i.platform ? ctx.platformAdmin : !i.permission || ctx.permissions.has(i.permission)) && !closed.includes(i.href)).map((i) => ({ ...i, label: say(i.label, ctx.company), keywords: i.keywords && say(i.keywords, ctx.company) })),
  })).filter((g) => g.items.length > 0);
  const [c] = await withUser(ctx.userId, (tx) => tx<{ notices: number; today: number; inbox: number }[]>`
    select (select count(*) from notifications where read_at is null)::int as notices,
      (select count(*) from tasks where location_id = ${ctx.location.id} and status = 'open' and (owner_id = ${ctx.userId} or owner_id is null))::int as today,
      (select count(*) from conversations cv where cv.location_id = ${ctx.location.id} and cv.status = 'open' and cv.unread_count > 0
        and not exists (select 1 from contacts x where x.id = cv.contact_id and x.lifecycle = 'not_lead'))::int as inbox`);
  after(() => freshenLocation(ctx.location.id).catch((e) => console.error("refresh on visit failed", e)));

  return (
    <CompanyProvider company={ctx.company}>
    <Shell
      nav={nav}
      create={CREATE.filter((c) => !c.permission || ctx.permissions.has(c.permission))}
      daily={arrange(nav, ctx.roles)}
      user={{ email: ctx.email, name: ctx.fullName, roles: ctx.roles }}
      locations={ctx.locations}
      activeLocationId={ctx.location.id}
      brand={ctx.organization.brand}
      unread={c.notices}
      counts={{ "/actions": c.today, "/conversations": c.inbox }}
      aiEnabled={ctx.permissions.has("ai.use") && ctx.company.features.ai && aiConfigured()}
    >
      {ctx.location.isDemo && (
        <div role="status" className="mb-5 flex items-start gap-2 rounded-2xl border border-warning/25 bg-warning/8 px-3.5 py-2 text-[12.5px] text-warning md:items-center md:rounded-full md:py-1.5">
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning md:mt-0" aria-hidden />
          <span>Demo data. This location holds sample records for training and testing. Nothing here is live business information.</span>
        </div>
      )}
      {children}
    </Shell>
    </CompanyProvider>
  );
}
