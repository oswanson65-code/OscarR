import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { here } from "@/lib/hq/data";
import type { Data, Kind, Status } from "@/lib/hq/types";
import { sheetsFor } from "@/lib/nav/items";
import { FieldSheet, type FieldFile, type Gear } from "@/components/hq/field-sheet";
import { PHONE } from "@/lib/hq/starter/make";

export const metadata = { title: "Field sheet" };
const LINKS = ["tools-and-materials", "site-layouts", "valve-programming", "install-a-system", "photograph-a-job", "troubleshoot-a-system", "extra-work-approval", "when-to-stop-and-call", "installer-labor-rates", "watch-the-full-install", "installer-academy"];

export default async function Field() {
  const ctx = await requirePage("hq.view");
  if (!sheetsFor(ctx.roles).field) redirect("/forbidden");
  const d = await withUser(ctx.userId, async (tx) => ({
    gear: await tx<{ id: string; slug: string; title: string; summary: string; data: Data }[]>`select coalesce(i.data->>'id', i.slug) as id, i.slug, i.title, i.summary, i.data from hq_items i where ${here(tx, ctx)} and i.kind = 'product' and i.status = 'approved' order by i.data->>'category', i.title`,
    files: await tx<{ slug: string; kind: Kind; title: string; data: Data; missing: boolean }[]>`select i.slug, i.kind, i.title, i.data, coalesce(i.drive->>'state' = 'missing', false) as missing from hq_items i where ${here(tx, ctx)} and i.status = 'approved' and (i.source_url is not null or i.file_path is not null or i.drive_id is not null)
      and (i.kind in ('file', 'video', 'link') or (i.kind = 'lesson' and i.data ? 'slot')) and i.department = 'installations' order by coalesce((i.data->>'order')::int, 100), i.title`,
    links: await tx<{ slug: string; status: Status }[]>`select i.slug, i.status from hq_items i where ${here(tx, ctx)} and i.status = 'approved' and i.slug = any(${LINKS})`,
    place: (await tx<{ contacts: string | null }[]>`select hq->>'contacts' as contacts from locations where id = ${ctx.location.id}`)[0]?.contacts ?? "",
  }));
  return <FieldSheet gear={d.gear.map((g): Gear => ({ id: g.id, slug: g.slug, title: g.title, summary: g.summary, category: g.data.category ?? "Other", specs: g.data.specs ?? [], sizes: g.data.sizes ?? [], install: g.data.install ?? [], issues: g.data.issues ?? [], model: g.data.model ?? "" }))}
    files={d.files.filter((f) => !f.missing).map((f): FieldFile => ({ slug: f.slug, title: f.title, video: f.kind === "video" || (f.kind === "lesson" && f.data.category !== "Site layout"), category: f.data.category ?? "", products: f.data.products ?? [] }))} have={d.links.map((l) => l.slug)} contacts={d.place} phone={PHONE} />;
}
