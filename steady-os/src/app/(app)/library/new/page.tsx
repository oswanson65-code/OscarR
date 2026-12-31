import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { DEPT_IDS, KIND_IDS, type Content } from "@/lib/hq/types";
import { EditPage } from "@/components/hq/edit-page";
import { PageHeader } from "@/components/ui/basic";

export const metadata = { title: "Add" };

export default async function New({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("hq.edit"), sp = await searchParams;
  // ?from= starts a local version of a company document.
  const [src] = sp.from ? await withUser(ctx.userId, (tx) => tx<{ id: string; c: Content | null }[]>`select id, hq_content(id) as c from hq_items where organization_id = ${ctx.organization.id} and slug = ${sp.from!} and location_id is null`) : [];
  const content: Content = src?.c ?? { kind: KIND_IDS.find((k) => k === sp.kind) ?? (sp.title ? "sop" : "file"), title: (sp.title ?? "").slice(0, 200), department: DEPT_IDS.find((d) => d === sp.dept) ?? "company", source_kind: "company", audience: [], level: "team", data: {}, links: [] };
  return <div className="mx-auto max-w-3xl"><PageHeader title={src ? `${ctx.location.name} version` : "Add to the library"} description={src ? "This replaces the company version at this location only." : undefined} /><EditPage key={src?.id ?? sp.kind} ctx={ctx} content={content} base={src?.id} local={!!src} /></div>;
}
