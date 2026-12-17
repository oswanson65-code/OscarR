import { requirePage } from "@/lib/auth/context";
import { NAV } from "@/lib/nav/items";
import { Shell } from "@/components/shell/shell";
import { withUser } from "@/lib/db";
import { aiConfigured } from "@/lib/ai/provider";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requirePage();
  // Only built modules show in the navigation; roadmap pages stay reachable at /soon/<module>.
  const nav = NAV.map((g) => ({
    label: g.label,
    items: g.items.filter((i) => ctx.permissions.has(i.permission) && !i.phase),
  })).filter((g) => g.items.length > 0);
  const [{ n }] = await withUser(ctx.userId, (tx) => tx<{ n: number }[]>`select count(*)::int as n from notifications where read_at is null`);

  return (
    <Shell
      nav={nav}
      user={{ email: ctx.email, name: ctx.fullName, roles: ctx.roles }}
      locations={ctx.locations}
      activeLocationId={ctx.location.id}
      brand={ctx.organization.brand}
      unread={n}
      aiEnabled={ctx.permissions.has("ai.use") && aiConfigured()}
    >
      {ctx.location.isDemo && (
        <div role="status" className="mb-5 flex items-start gap-2 rounded-2xl border border-warning/25 bg-warning/8 px-3.5 py-2 text-[12.5px] text-warning md:items-center md:rounded-full md:py-1.5">
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning md:mt-0" aria-hidden />
          <span>Demo data. This location holds sample records for training and testing. Nothing here is live business information.</span>
        </div>
      )}
      {children}
    </Shell>
  );
}
