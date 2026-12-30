import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import type { Content } from "@/lib/hq/types";
import { EditPage } from "@/components/hq/edit-page";
import { PageHeader } from "@/components/ui/basic";

export const metadata = { title: "Edit" };

export default async function Edit({ params }: { params: Promise<{ slug: string }> }) {
  const ctx = await requirePage("hq.edit"), { slug } = await params;
  const [i] = await withUser(ctx.userId, (tx) => tx<{ id: string; status: string; location_id: string | null; c: Content | null }[]>`select id, status, location_id, hq_content(id) as c from hq_items where organization_id = ${ctx.organization.id} and slug = ${slug}`);
  if (!i?.c) notFound();
  return <div className="mx-auto max-w-3xl"><PageHeader title={`Edit ${i.c.title}`} /><EditPage ctx={ctx} content={i.c} id={i.id} slug={slug} status={i.status} local={!!i.location_id} /></div>;
}
