import { requirePage } from "@/lib/auth/context";
import { NAV } from "@/lib/nav/items";
import { Shell } from "@/components/shell/shell";
import { withUser } from "@/lib/db";
import { aiConfigured } from "@/lib/ai/provider";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requirePage();
  const canSeeUnbuilt = ctx.permissions.has("settings.manage");
  const nav = NAV.map((g) => ({
    label: g.label,
    items: g.items.filter((i) => ctx.permissions.has(i.permission) && (!i.phase || canSeeUnbuilt)),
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
        <div role="status" className="mb-4 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[13px] text-warning">
          Demo data. This location holds sample records for training and testing. Nothing here is live business information.
        </div>
      )}
      {children}
    </Shell>
  );
}
