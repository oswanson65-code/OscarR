import { requirePage } from "@/lib/auth/context";
import { NAV } from "@/lib/nav/items";
import { driveState } from "@/lib/hq/drive";
import { Block, Row, Rows } from "@/components/hq/parts";
import { Badge, PageHeader } from "@/components/ui/basic";

export const metadata = { title: "Settings" };
export default async function Setup() {
  const ctx = await requirePage("settings.manage"), drive = await driveState(ctx.organization.id);
  const older = NAV.flatMap((g) => g.items).filter((i) => !["/", "/settings", "/companies", "/integrations"].includes(i.href) && (!i.permission || ctx.permissions.has(i.permission)));
  return (
    <div className="mx-auto max-w-3xl space-y-9">
      <PageHeader title="Settings" />
      <Rows>
        {ctx.permissions.has("hq.standards") && <Row href="/review/drive" icon="Library" title="Google Drive" detail="Which folders feed the library" right={<Badge tone={drive.on ? "success" : "neutral"}>{drive.on ? "Connected" : "Not connected"}</Badge>} />}
        <Row href="/settings" icon="Settings" title="Brand and locations" detail="Name, colors, time zones" />
        {ctx.permissions.has("users.manage") && <Row href="/settings?tab=users" icon="ShieldCheck" title="Sign-in accounts" detail="Every role each person holds" />}
        {ctx.permissions.has("integrations.manage") && <Row href="/integrations" icon="Plug" title="Other connections" detail="Flyra, GoHighLevel and Facebook" />}
        {ctx.platformAdmin && <Row href="/companies" icon="Building2" title="Companies" />}
      </Rows>
      <Block title="Older CRM screens"><p className="mb-3 text-[14px] text-muted">Flyra runs customers, jobs and money now. These screens and their data are kept here. Only the owner and administrators can open them.</p><Rows>{older.map((i) => <Row key={i.href} href={i.href} icon={i.icon} title={i.label} />)}</Rows></Block>
    </div>
  );
}
