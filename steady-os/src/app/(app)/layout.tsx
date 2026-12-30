import { after } from "next/server";
import { getAppContext, requirePage } from "@/lib/auth/context";
import { CREATE, HQ_CREATE, HQ_NAV, hqMain, NAV } from "@/lib/nav/items";
import { arrange, homesFor } from "@/lib/home/kinds";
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
  const hq = ctx.company.home;
  const crm = NAV.map((g) => ({ ...g, items: g.items.flatMap((i) => (i.href === "/" && hq ? (homesFor(ctx.roles).length ? [{ ...i, label: "Today", href: "/today" }] : []) : [i])) }));
  const nav = crm.map((g) => ({
    label: g.label,
    items: g.items.filter((i) => (i.platform ? ctx.platformAdmin : !i.permission || ctx.permissions.has(i.permission)) && !closed.includes(i.href)).map((i) => ({ ...i, label: say(i.label, ctx.company), keywords: i.keywords && say(i.keywords, ctx.company) })),
  })).filter((g) => g.items.length > 0);
  const may = (i: { permission?: Parameters<typeof ctx.permissions.has>[0] }) => !i.permission || ctx.permissions.has(i.permission);
  const headquarters = hq ? { main: { label: "", items: hqMain(ctx.roles).filter(may) }, manage: { label: "Manage", items: HQ_NAV.manage.filter(may) } } : null;
  const settings = nav.flatMap((g) => g.items).filter((i) => i.href === "/settings");
  const daily = headquarters
    ? { main: headquarters.main, extra: [{ ...headquarters.manage, items: [...headquarters.manage.items, ...settings] }].filter((g) => g.items.length), more: nav.map((g) => ({ ...g, items: g.items.filter((i) => i.href !== "/settings") })).filter((g) => g.items.length) }
    : arrange(nav, ctx.roles);
  const [c] = await withUser(ctx.userId, (tx) => tx<{ notices: number; today: number; inbox: number; work: number; review: number }[]>`
    select (select count(*) from notifications where read_at is null)::int as notices,
      (select count(*) from tasks where location_id = ${ctx.location.id} and status = 'open' and (owner_id = ${ctx.userId} or owner_id is null))::int as today,
      (select count(*) from conversations cv where cv.location_id = ${ctx.location.id} and cv.status = 'open' and cv.unread_count > 0
        and not exists (select 1 from contacts x where x.id = cv.contact_id and x.lifecycle = 'not_lead'))::int as inbox,
      ${hq ? tx`(select count(*) from hq_work where owner_id = ${ctx.userId} and status in ('open', 'doing', 'blocked') and kind in ('task', 'step', 'project', 'decision', 'question'))::int` : tx`0`} as work,
      ${hq && ctx.permissions.has("hq.approve") ? tx`(select count(*) from hq_work where organization_id = ${ctx.organization.id} and kind in ('question', 'idea') and level = 'managers' and status = 'open' and parent_id is null)::int` : tx`0`} as review`);
  after(() => freshenLocation(ctx.location.id).catch((e) => console.error("refresh on visit failed", e)));

  return (
    <CompanyProvider company={ctx.company}>
    <Shell
      nav={headquarters ? [headquarters.main, headquarters.manage, ...nav] : nav}
      create={[...(hq ? HQ_CREATE : []), ...CREATE].filter(may)}
      daily={daily}
      user={{ email: ctx.email, name: ctx.fullName, roles: ctx.roles }}
      locations={ctx.locations}
      activeLocationId={ctx.location.id}
      brand={ctx.organization.brand}
      unread={c.notices}
      counts={{ "/actions": c.today, "/conversations": c.inbox, "/work": c.work, "/review": c.review }}
      hq={hq}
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
